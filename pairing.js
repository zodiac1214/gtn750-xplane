// ponytail: AbortSignal.timeout is missing before iOS 16 Safari; without it every engine and G5 poll fails.
if(!AbortSignal.timeout)AbortSignal.timeout=ms=>{const c=new AbortController();setTimeout(()=>c.abort(),ms);return c.signal;};
// Migrate the key from previously paired tabs so Safari can reuse it on this origin.
const panelPairing = (() => {
  // A browser that blocks web storage throws on every access: keep the key in memory then.
  const get = (store, k) => { try { return window[store].getItem(k); } catch (e) { return null; } };
  const put = (store, k, v) => { try { window[store].setItem(k, v); } catch (e) {} };
  const drop = (store, k) => { try { window[store].removeItem(k); } catch (e) {} };
  const supplied = new URLSearchParams(location.hash.slice(1)).get('key');
  let key = supplied || get('sessionStorage', 'panelKey') || get('localStorage', 'panelKey');
  if (key) {
    put('localStorage', 'panelKey', key);
    drop('sessionStorage', 'panelKey');
  }
  // On an open bridge (the default) every device on the local network may control the sim.
  return {key:()=>get('localStorage', 'panelKey')||key||(panelOpen?'lan':null)};
})();
// Full-screen toggle for tablets. Hidden where the browser has no full-screen API (iPhone Safari)
// or the panel already runs full screen from the Home Screen icon.
const panelFramed = window.top !== window;  // inside /gtn-engine
if (panelFramed) document.documentElement.classList.add('framed');
function fullscreenKey(button) {
  const doc = panelFramed ? window.top.document : document, root = doc.documentElement;
  if (panelFramed && button && !button.closest('.bezel')) { button.hidden = true; return; }
  const enter = root.requestFullscreen || root.webkitRequestFullscreen;
  const leave = doc.exitFullscreen || doc.webkitExitFullscreen;
  const active = () => doc.fullscreenElement || doc.webkitFullscreenElement;
  const installed = navigator.standalone || matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
  if (!button || !enter || installed) { if (button) button.hidden = true; return; }
  const icon = on => '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">' +
    (on ? '<path d="M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6"/>' : '<path d="M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6"/>') + '</svg>';
  const sync = () => {
    const on = !!active();
    button.innerHTML = icon(on);
    button.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
    button.title = button.getAttribute('aria-label');
  };
  button.onclick = () => {
    const result = active() ? leave.call(doc) : enter.call(root);
    if (result && result.catch) result.catch(() => {});
  };
  doc.addEventListener('fullscreenchange', sync);
  doc.addEventListener('webkitfullscreenchange', sync);
  sync();
}
addEventListener('DOMContentLoaded', () => fullscreenKey(document.getElementById('fullscreen')));
// Panel switcher: one small key on every page that opens a menu of the panels
// (G5s at /g5, GTN 750 at /, radio stack at /avionics, one engine's monitor at /single-engine, every engine at /engines). The GTN has it on the bezel; the
// other pages have it in the bottom-left corner, opposite the full-screen key. On the bezel it sits just
// above the full-screen key, below Direct-To, so it stays next to full screen like on the other pages.
// Changing page leaves browser full screen (it belongs to one page), so when it was on,
// the new page asks for one tap to turn it back on. From the Home Screen icon there is nothing to restore.
function panelSwitcher(fullscreenButton) {
  const doc = document, root = doc.documentElement;
  const panels = [['/g5', 'G5'], ['/', 'GTN 750'], ['/avionics', 'Radios'], ['/single-engine', '1 engine'], ['/engines', '2 engines'], ['/gtn-engine', 'GTN + engine']];
  const here = (panelFramed ? window.top.location : location).pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/';
  const enter = root.requestFullscreen || root.webkitRequestFullscreen;
  const top = window.top.document, active = () => top.fullscreenElement || top.webkitFullscreenElement;
  const style = doc.createElement('style');
  style.textContent =
    '#panelSwitch{display:grid;place-items:center;color:#d8d8d4}' +
    '#panelSwitch.corner{position:fixed;z-index:2;left:max(4px,env(safe-area-inset-left));bottom:max(0px,env(safe-area-inset-bottom));width:44px;height:30px;padding:0;border:0;background:transparent;color:#bdc9d0;box-shadow:none;min-height:0}' +
    '.bezel #panelSwitch{position:absolute;bottom:calc(3% + 58px);min-height:48px;min-width:58px;padding:2px 5px}' +
    '#panelMenu{margin:auto auto max(8px,env(safe-area-inset-bottom));padding:8px;width:fit-content;max-width:94vw;border:1px solid #71808b;border-radius:10px;background:#15191d;color:#fff;overflow:visible}' +
    '#panelMenu::backdrop{background:#0008}#panelMenu nav{display:flex;gap:8px}' +
    '#panelMenu a{display:grid;place-items:center;min-width:96px;min-height:56px;padding:0 14px;border:1px solid #61707c;border-radius:6px;background:#2b333b;color:#fff;font:600 17px Arial,sans-serif;text-decoration:none;-webkit-tap-highlight-color:transparent}' +
    '@media (max-width:480px){#panelMenu nav{gap:5px}#panelMenu a{min-width:0;padding:0 10px;font-size:15px}}' +
    '#panelMenu a[aria-current]{border-color:#65e9ff;color:#65e9ff;background:#10262c}' +
    '#panelMenu a:focus-visible{outline:3px solid #65e9ff;outline-offset:1px}' +
    '#panelRestore{position:fixed;z-index:9;inset:0;display:grid;place-items:center;width:100%;height:100%;margin:0;border:0;border-radius:0;background:#000a;color:#fff;font:600 18px Arial,sans-serif;box-shadow:none}' +
    '#panelRestore span{padding:14px 20px;border:1px solid #71808b;border-radius:8px;background:#15191d}';
  doc.head.appendChild(style);

  const menu = doc.createElement('dialog');
  menu.id = 'panelMenu';
  menu.setAttribute('aria-label', 'Switch panel');
  const nav = doc.createElement('nav');
  for (const [path, name] of panels) {
    const link = doc.createElement('a');
    link.href = path;
    link.textContent = name;
    if (panelFramed) link.target = '_top';
    if (path === here) link.setAttribute('aria-current', 'page');
    link.onclick = event => {
      if (path === here) { event.preventDefault(); menu.close(); return; }
      try { if (active()) sessionStorage.setItem('panelFullscreen', '1'); } catch (e) {}
    };
    nav.appendChild(link);
  }
  menu.appendChild(nav);
  // A tap outside the menu (on the backdrop) closes it.
  menu.addEventListener('click', event => { if (event.target === menu) menu.close(); });
  doc.body.appendChild(menu);

  const key = doc.createElement('button');
  key.id = 'panelSwitch';
  key.type = 'button';
  key.setAttribute('aria-haspopup', 'dialog');
  key.setAttribute('aria-label', 'Switch panel');
  key.title = 'Switch panel';
  key.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round">' +
    '<rect x="3" y="3" width="7.5" height="18" rx="1"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1"/></svg>';
  key.onclick = () => { if (menu.showModal) menu.showModal(); else menu.setAttribute('open', ''); };
  const bezel = fullscreenButton && fullscreenButton.closest('.bezel');
  if (panelFramed && !bezel) return;
  if (bezel) bezel.insertBefore(key, fullscreenButton);
  else { key.className = 'corner'; doc.body.appendChild(key); }

  let restore = false;
  try { restore = sessionStorage.getItem('panelFullscreen') === '1'; sessionStorage.removeItem('panelFullscreen'); } catch (e) {}
  const installed = navigator.standalone || matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
  if (restore && enter && !installed && !active()) {
    const cover = doc.createElement('button');
    cover.id = 'panelRestore';
    cover.type = 'button';
    cover.innerHTML = '<span>Tap to return to full screen</span>';
    cover.onclick = () => {
      cover.remove();
      const result = enter.call(root);
      if (result && result.catch) result.catch(() => {});
    };
    doc.body.appendChild(cover);
  }
}
addEventListener('DOMContentLoaded', () => panelSwitcher(document.getElementById('fullscreen')));
