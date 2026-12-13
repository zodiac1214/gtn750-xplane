// Navigraph Charts in the cockpit GTN 750. The plugin runs this in the Navigraph pages of X-Plane's browser (plugin/src/unit.cpp),
// with the address of the GTN page and its settings. It is the Navigraph site itself, with the pilot's own sign-in; nothing is
// read from it or kept. Two kinds of page:
//   signing in   the site's and Navigraph's own sign-in pages, where the GTN's screen is, with a key back to the GTN
//   /favicon.ico an empty address of the same site, so the sign-in counts: it holds the GTN page, and the charts site over it
((panel, settings) => {
  if (window.gtnBezel) return;
  const xplane = window.xplane || {}, root = document.documentElement;
  // A click in a text box asks X-Plane for the keyboard, a click elsewhere gives it back. Not focusin: the page gets no focus
  // events until X-Plane has given the pop-up the keyboard.
  const isText = n => !!n?.matches?.('textarea,[contenteditable=true],input:not([type=checkbox],[type=radio],[type=button],[type=submit],[type=range])');
  const keyboard = doc => doc.addEventListener('click', () => setTimeout(() => xplane.gtnTyping?.(isText(doc.activeElement))), true);

  if (location.pathname !== '/favicon.ico') {
    const unit = innerWidth / 840, zoom = 600 * unit / 640;  // the site as on a phone 640 wide, in the screen (bezel.css)
    root.style.cssText += ';overflow:hidden;background:#1b1c1e';
    const at = {position: 'absolute', left: 104 * unit / zoom + 'px', top: 30 * unit / zoom + 'px', width: '640px', height: 708 * unit / zoom + 'px',
      margin: 0, 'min-height': 0, overflow: 'auto', zoom, transform: 'translateZ(0)'};  // transform: the site's fixed parts stay inside
    for (const name in at) document.body.style.setProperty(name, at[name], 'important');
    keyboard(document);
    const back = document.createElement('button');
    back.textContent = 'HOME'; back.setAttribute('aria-label', 'Back to the GTN 750'); back.onclick = () => xplane.gtnPanel?.();
    back.style.cssText = 'position:absolute;left:775px;top:26px;width:58px;height:32px;padding:0;font:bold 14px sans-serif;color:#fff;background:#111;border:1px solid #70757c;border-radius:5px;transform-origin:0 0;zoom:' + unit;
    root.append(back);
    window.gtnBezel = (part, event) => {if ((part === 'home' || part === 'dto') && event === 'up') xplane.gtnPanel?.();};
    window.gtnPower = on => {root.style.visibility = document.body.style.visibility = on ? '' : 'hidden';};
    if (location.host !== 'charts.navigraph.com') return xplane.gtnSignIn?.();
    // On the charts site: press its Sign In key once, and go on to the charts when there is none any more.
    let quiet = 0;
    setInterval(() => {
      const signIn = [...document.querySelectorAll('#root *')].find(b => !b.children.length && /^\s*(sign|log) ?in\s*$/i.test(b.textContent));
      const busy = signIn || /[?&](code|error)=/.test(location.search) || document.querySelectorAll('#root *').length < 20;
      quiet = busy ? 0 : quiet + 1;
      if (signIn && !sessionStorage.gtnSignIn) {sessionStorage.gtnSignIn = 1; signIn.click();}
      if (quiet === 8) {delete sessionStorage.gtnSignIn; location.href = '/favicon.ico';}
    }, 500);
    return;
  }

  document.title = 'GTN 750';
  xplane.gtnTyping?.(false);
  const frame = css => {const f = document.createElement('iframe'); f.style.cssText = 'position:absolute;border:0;margin:0;' + css; document.body.append(f); return f;};
  document.body.replaceChildren(); document.body.style.cssText = 'margin:0;background:#1b1c1e;overflow:hidden';
  const gtn = frame('left:0;top:0;width:100%;height:100%'), origin = new URL(panel).origin;
  const tell = message => gtn.contentWindow.postMessage(message, origin);
  let on = true;
  gtn.onload = () => tell({gtnPower: on});
  gtn.contentWindow.location.replace(panel + '&settings=' + encodeURIComponent(JSON.stringify(settings)));

  const charts = frame('visibility:hidden;transform-origin:0 0');
  charts.allow = 'fullscreen';
  charts.onload = () => {
    let doc = null;
    try {doc = charts.contentDocument;} catch (e) {}
    if (!doc) {  // it went to sign in, which does not work in a frame
      sessionStorage.removeItem('gtnSignIn'); location.href = '/';
      return;
    }
    keyboard(doc);
  };
  let box = null;
  const show = () => {charts.style.visibility = box && on ? 'visible' : 'hidden';};
  addEventListener('message', e => {
    if (e.source !== gtn.contentWindow || e.origin !== origin || !e.data) return;
    if (e.data.gtnTyping === false) return xplane.gtnTyping?.(false);
    if (e.data.gtnMove) return xplane.gtnBezel?.(e.data.gtnMove);  // a key or knob of the pop-up: the 3D unit moves along
    if (!('gtnCharts' in e.data)) return;
    box = e.data.gtnCharts;
    if (box) {
      const [x, y, w, h] = box, zoom = w / 800;  // the charts site laid out 800 wide
      Object.assign(charts.style, {left: x + 'px', top: y + 'px', width: '800px', height: h / zoom + 'px', transform: 'scale(' + zoom + ')'});
      if (!charts.src) charts.src = '/';
    }
    show();
  });
  window.gtnBezel = (...press) => tell({gtnBezel: press});
  window.gtnPower = value => {on = value; tell({gtnPower: on}); show();};
})
