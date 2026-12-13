// The GTN 750 as X-Plane shows it in the cockpit (/in-sim, bezel.js), on the plugin's test server on port 8750: the unit fills
// the page, the screen sits where 3D/GTN750_screen.obj picks it out, and the keys and knobs work from the pop-up and from 3D.
// It tunes the test server's radios. GTN_SHOTS=<folder> saves pictures.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const {chromium} = require('playwright-core');
const base = 'http://localhost:8750';
(async () => {
  if (!process.env.GTN_TEST_SERVER) throw new Error('This test tunes the radios: run it on the test server (GTN_TEST_SERVER=1).');
  // X-Plane's browser is Chromium 117. Newer ones keep public sites from showing a local address, which the Charts page needs.
  const args = ['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests'];
  const browser = await chromium.launch(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH, args} : {channel:'chrome', args});
  try {
    const page = await browser.newPage({viewport:{width:1680,height:1616}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const shot = name => process.env.GTN_SHOTS && page.screenshot({path:process.env.GTN_SHOTS+'/'+name+'.png'});
    // What the page would tell the plugin, so the 3D unit moves too.
    await page.addInitScript(() => {window.told = []; window.xplane = {gtnBezel: o => window.told.push(o)};});
    const told = () => page.evaluate(() => window.told.splice(0));
    const sim = (...args) => page.evaluate(a => gtnBezel(...a), args);
    const title = () => page.locator('#title').innerText();
    const standby = r => page.locator('[data-radio="'+r+'"] span').innerText();
    const rim = async (part, side) => {const b = await page.locator('.knob.'+part).boundingBox(); await page.mouse.click(b.x + b.width*(side > 0 ? .92 : .08), b.y + b.height/2);};
    const middle = async part => {const b = await page.locator('.knob.'+part).boundingBox(); return [b.x + b.width/2, b.y + b.height/2];};

    await page.goto(base+'/in-sim');
    await page.locator('.homeTiles button').first().waitFor();
    await page.waitForFunction(() => aircraft && paired);
    // Known radios to start from, whatever ran before.
    await page.evaluate(async () => {
      for (const [what, value] of [['com1_standby_khz', 119100], ['swap_com1'], ['com1_standby_khz', 122800], ['nav1_standby_khz', 114300], ['nav1_volume', 0]]) await sendControl(what, value);
    });
    await page.waitForFunction(() => aircraft.com1_active_khz === 119100 && aircraft.com1_standby_khz === 122800);

    // The same numbers as art/3d/layout.py, at any size of the page.
    for (const [width, height] of [[840, 808], [1260, 1212], [1680, 1616]]) {
      await page.setViewportSize({width, height});
      await page.waitForTimeout(100);
      const k = width/840, box = await page.locator('.display').boundingBox();
      for (const [got, want] of [[box.x, 104], [box.y, 30], [box.width, 600], [box.height, 708]]) assert(Math.abs(got - want*k) < 1, 'screen at '+width+': '+JSON.stringify(box));
      assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]), [width, height]);
    }
    assert(!(await page.locator('aside').isVisible()) && !(await page.locator('#fullscreen').isVisible()), 'only the GTN is in the cockpit');
    await shot('home');

    // Keys on the pop-up work the page and move the 3D unit; held HOME opens the map.
    await page.locator('#dto').click();
    assert.match(await title(), /Direct/i);
    assert.deepEqual(await told(), [{part:'dto', event:'down', step:0}, {part:'dto', event:'up', step:0}]);
    await shot('direct-to');
    await page.locator('#home').click();
    assert.equal(await page.locator('.homeTiles').count(), 1);
    await told();
    // The same from the 3D cockpit, which already moved.
    await sim('dto', 'down'); await sim('dto', 'up');
    assert.match(await title(), /Direct/i);
    await sim('home', 'down'); await page.waitForTimeout(900); await sim('home', 'up');
    await page.locator('#movingMap').waitFor();
    await page.waitForTimeout(400);
    const canvas = await page.locator('#movingMap').evaluate(c => ({px: c.width, css: c.offsetWidth}));
    assert(Math.abs(canvas.px - 2*canvas.css) <= 2, 'the map is drawn at the size it is shown: '+JSON.stringify(canvas));
    await shot('map');
    assert.deepEqual(await told(), []);

    // Right knobs: COM 1 standby first. Large knob MHz, small knob 25 kHz.
    assert.equal(await standby('com1'), '122.800');
    await rim('outer', 1); await rim('inner', -1);
    await page.waitForFunction(() => aircraft.com1_standby_khz === 123775);
    assert.equal(await standby('com1'), '123.775');
    assert.deepEqual(await told(), [{part:'outer', event:'turn', step:1}, {part:'inner', event:'turn', step:-1}]);
    for (let i = 0; i < 3; i++) await sim('inner', 'turn', 1);
    await sim('outer', 'turn', -1);
    assert.equal(await standby('com1'), '122.850', 'shown at once');
    await page.waitForFunction(() => aircraft.com1_standby_khz === 122850);
    // The wheel turns them too.
    await page.mouse.move(...await middle('inner')); await page.mouse.wheel(0, 100); await page.mouse.wheel(0, 100);
    await page.waitForFunction(() => aircraft.com1_standby_khz === 122800);
    // Hold: transfer. Push: NAV, 50 kHz steps, and its volume.
    const [x, y] = await middle('inner');
    const hold = async ms => {await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(ms); await page.mouse.up();};
    await hold(900);
    await page.waitForFunction(() => aircraft.com1_active_khz === 122800);
    await page.waitForFunction(() => document.querySelector('[data-active="com1"] strong').textContent === '122.800');
    await hold(900);
    await page.waitForFunction(() => aircraft.com1_active_khz === 119100);
    await hold(50);
    assert.match(await page.locator('#knobLegend').innerText(), /Nav Freq/);
    await sim('inner', 'turn', 1);
    await page.waitForFunction(() => aircraft.nav1_standby_khz === 114350);
    await sim('inner', 'turn', -1);
    await page.waitForFunction(() => aircraft.nav1_standby_khz === 114300);
    await sim('volume', 'turn', 1); await sim('volume', 'turn', 1);
    await page.waitForFunction(() => Math.abs(aircraft.nav1_volume - .1) < .001);
    assert.equal(await page.locator('em.volume').innerText(), 'VOL 10%');
    await shot('nav-volume');
    await sim('volume', 'turn', -1); await sim('volume', 'turn', -1);
    await page.waitForFunction(() => aircraft.nav1_volume === 0);
    await sim('inner', 'down'); await sim('inner', 'up');
    assert.match(await page.locator('#knobLegend').innerText(), /Com Freq/);

    // With a letter keypad open the knobs spell.
    await sim('dto', 'down'); await sim('dto', 'up');
    const pad = page.locator('#screen .pad:not(.num) input');
    await page.getByRole('button', {name:'Waypoint Identifier'}).click();
    await pad.waitFor();
    await sim('inner', 'turn', 1); await sim('inner', 'turn', 1); await sim('outer', 'turn', 1); await sim('inner', 'turn', -1);
    assert.equal(await pad.inputValue(), 'B9');
    await sim('outer', 'turn', -1);
    assert.equal(await pad.inputValue(), 'B');
    await shot('keypad');

    // No power: a dark screen. Power back: the Home page.
    await page.evaluate(() => gtnPower(false));
    assert(!(await page.locator('#title').isVisible()) && await page.locator('.knob.outer').isVisible());
    await shot('unpowered');
    await page.evaluate(() => gtnPower(true));
    assert.equal(await page.locator('.homeTiles').count(), 1);

    // The tablet page is untouched.
    await page.goto(base+'/');
    await page.locator('.homeTiles button').first().waitFor();
    assert.equal(await page.locator('.knob').count(), 0);
    assert(await page.locator('aside').isVisible());
    // With the plugin of an earlier version still loaded, Charts says what to do.
    await page.goto(base+'/in-sim');
    await page.getByRole('button', {name:'Charts', exact:true}).click();
    await page.getByText('Quit X-Plane and start it again').waitFor();
    assert.deepEqual(errors, []);

    // Charts. This stands in for the plugin: it moves the browser, and runs charts.js in the Navigraph pages. The stand-in site
    // signs in on its own main page, and like the real one its sign-in page refuses to be framed.
    const script = fs.readFileSync(path.join(__dirname, '..', 'charts.js'), 'utf8');
    const sim2 = await browser.newPage({viewport:{width:1680,height:1616}});
    const calls = [], html = (body, headers) => ({status:200, headers:{'content-type':'text/html', ...headers}, body});
    await sim2.route('https://charts.navigraph.com/**', r => {
      const url = new URL(r.request().url());
      if (url.pathname === '/favicon.ico') return r.fulfill(html('<body></body>'));
      r.fulfill(html('<body><div id="root"></div><script>if(location.search)localStorage.user="pilot",history.replaceState(0,"","/");'+
        'root.innerHTML=localStorage.user?"<input id=search>"+"<p>chart</p>".repeat(30):"<button onclick=\'location.href=\\"https://identity.api.navigraph.com/login\\"\'>SIGN IN</button>"</script></body>'));
    });
    await sim2.route('https://identity.api.navigraph.com/**', r => r.fulfill(html('<body><a id=ok href="https://charts.navigraph.com/?code=1">ok</a><input id=mail></body>', {'x-frame-options':'SAMEORIGIN'})));
    let settings = [];
    const go = url => setTimeout(() => sim2.goto(url).catch(() => {}), 50);
    for (const [name, act] of [['gtnBezel', () => {}], ['gtnCharts', list => {settings = list; go('https://charts.navigraph.com/favicon.ico');}], ['gtnPanel', () => go(base+'/in-sim')], ['gtnSignIn', () => {}], ['gtnTyping', () => {}]])
      await sim2.exposeFunction('plugin_'+name, arg => {calls.push(name+(arg === undefined ? '' : ':'+JSON.stringify(arg))); act(arg);});
    await sim2.addInitScript(() => {if (window === top) window.xplane = Object.fromEntries(['gtnBezel', 'gtnCharts', 'gtnPanel', 'gtnSignIn', 'gtnTyping'].map(n => [n, a => window['plugin_'+n](a)]));});
    sim2.on('load', () => {if (/navigraph/.test(sim2.url())) sim2.evaluate(script+'('+JSON.stringify(base+'/in-sim#charts=1')+','+JSON.stringify(settings)+')').catch(() => {});});

    await sim2.goto(base+'/in-sim');
    await sim2.evaluate(() => localStorage.setItem('gtnMapRange', '3'));
    await sim2.getByRole('button', {name:'Charts', exact:true}).click();
    const gtn = sim2.frameLocator('iframe').first(), charts = sim2.frameLocator('iframe').nth(1);
    await charts.getByText('SIGN IN').click();  // refused in the frame, so it goes on as the main page
    await sim2.waitForURL('https://identity.api.navigraph.com/**');
    await sim2.locator('#mail').click();
    if (process.env.GTN_SHOTS) await sim2.screenshot({path:process.env.GTN_SHOTS+'/sign-in.png'});
    await sim2.locator('#ok').click();
    await sim2.waitForURL('https://charts.navigraph.com/favicon.ico');
    await charts.getByText('chart').first().waitFor();
    assert(calls.includes('gtnSignIn') && calls.includes('gtnTyping:true'), String(calls));
    // The charts fill the GTN's page area; the radios stay on top and the softkeys below.
    const [area, view, keys] = [await gtn.locator('#screen').boundingBox(), await sim2.locator('iframe').nth(1).boundingBox(), await gtn.locator('#softkeys').boundingBox()];
    for (const k of ['x', 'y', 'width']) assert(Math.abs(area[k] - view[k]) < 2, JSON.stringify([area, view]));
    assert(view.height > 900 && Math.abs(view.y + view.height - keys.y) < 2, JSON.stringify([view, keys]));
    if (process.env.GTN_SHOTS) await sim2.screenshot({path:process.env.GTN_SHOTS+'/charts.png'});
    // The pop-up's own keys and knobs work there too and move the 3D unit; the pilot's settings came along.
    const key = await gtn.locator('#dto').boundingBox();
    await sim2.mouse.click(key.x + key.width/2, key.y + key.height/2);
    await gtn.locator('#title', {hasText:'Direct'}).waitFor({state:'attached'});
    await sim2.waitForFunction(() => true);
    assert(calls.some(c => c.startsWith('gtnBezel:') && c.includes('"dto"')), String(calls));
    assert.equal(await gtn.locator('body').evaluate(() => localStorage.getItem('gtnMapRange')), '3');
    await gtn.locator('#home').click();
    await gtn.getByRole('button', {name:'Charts', exact:true}).click();
    // Keys of the 3D unit reach the GTN page, the charts stay loaded behind other pages, and no power hides them.
    const shown = () => sim2.locator('iframe').nth(1).evaluate(f => f.style.visibility);
    const press = (...a) => sim2.evaluate(a => gtnBezel(...a), a);
    await charts.locator('#search').fill('KPDX');
    await press('dto', 'up'); await gtn.locator('#title', {hasText:'Direct'}).waitFor({state:'attached'});
    assert.equal(await shown(), 'hidden');
    await press('home', 'down'); await press('home', 'up');
    await gtn.getByRole('button', {name:'Charts', exact:true}).click();
    await sim2.waitForFunction(() => document.querySelectorAll('iframe')[1].style.visibility === 'visible');
    assert.equal(await charts.locator('#search').inputValue(), 'KPDX');
    await sim2.evaluate(() => gtnPower(false)); assert.equal(await shown(), 'hidden');
    await sim2.evaluate(() => gtnPower(true));
    await gtn.locator('.homeTiles').waitFor();  // it starts again on the Home page
    console.log('In-sim GTN 750: screen, keys, knobs, power and charts OK');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
