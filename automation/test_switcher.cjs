// Panel switcher: every page has a key that opens a menu of the panels, and each link opens its page.
// Read-only; runs against the plugin in X-Plane or its test server.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:800,height:1280},hasTouch:true});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const base = 'http://localhost:8750';
    const panels = [['/g5', 'G5'], ['/', 'GTN 750'], ['/avionics', 'Radios'], ['/single-engine', '1 engine'], ['/engines', '2 engines'], ['/gtn-engine', 'GTN + engine']];
    for (const [from] of panels) {
      for (const [to, name] of panels) {
        await page.goto(base+from);
        await page.getByRole('button', {name:'Switch panel'}).tap();
        const menu = page.getByRole('dialog', {name:'Switch panel'});
        assert(await menu.isVisible(), 'Menu did not open on '+from);
        const current = await menu.locator('[aria-current="page"]').innerText();
        assert.equal(current, panels.find(p => p[0] === from)[1], 'Wrong current panel on '+from);
        await menu.getByRole('link', {name, exact:true}).tap();
        if (to === from) { assert(!(await menu.isVisible()), 'Current panel link should just close the menu'); continue; }
        await page.waitForURL(base+to);
      }
    }
    // GTN + engine: the GTN page with the engine monitor framed in its side column, without its own keys.
    await page.goto(base+'/gtn-engine');
    const engine = page.frameLocator('#engineFrame');
    await engine.locator('#engineMonitor').waitFor();
    assert.equal(await engine.getByRole('button', {name:'Switch panel'}).count(), 0, 'Engine frame has its own switcher');
    // An iPad with Safari's toolbar showing leaves a short frame: the monitor must still fit, bottom row included.
    await page.setViewportSize({width:1180,height:734});
    await page.goto(base+'/gtn-engine');
    await engine.locator('#engineMonitor').waitFor();
    await page.waitForTimeout(500);
    const clipped = await engine.locator('#engineMonitor').evaluate(m => m.scrollHeight - m.clientHeight);
    assert(clipped <= 2, 'Engine monitor is clipped by '+clipped+'px beside the GTN');
    await page.setViewportSize({width:800,height:1280});
    // An iPad in full screen keeps safe areas top and bottom: the panel must fit between them, not under them.
    const full = await browser.newPage({viewport:{width:1180,height:820}, hasTouch:true});
    await full.addInitScript(() => {
      Object.defineProperty(navigator, 'standalone', {get:() => true});
      addEventListener('DOMContentLoaded', () => document.head.insertAdjacentHTML('beforeend', '<style>body{padding:32px 0 33px!important}</style>'));
    });
    await full.goto(base+'/gtn-engine');
    await full.waitForTimeout(800);
    await full.evaluate(() => dispatchEvent(new Event('resize')));  // fit again now that the padding is in
    await full.waitForTimeout(500);
    const fit = await full.evaluate(() => ({bottom:document.querySelector('main').getBoundingClientRect().bottom, zoom:document.querySelector('main').style.zoom}));
    assert(fit.bottom <= 820 - 33 + 1, 'Full-screen panel runs under the bottom safe area: '+fit.bottom);
    assert.equal(fit.zoom, '', 'Full-screen panel was shrunk to make up for the safe areas');
    await full.close();
    // Leaving a page in full screen asks for one tap on the next page to turn it back on.
    await page.goto(base+'/g5');
    await page.evaluate(() => sessionStorage.setItem('panelFullscreen', '1'));
    await page.goto(base+'/avionics');
    assert(await page.locator('#panelRestore').isVisible(), 'No full-screen restore prompt');
    await page.locator('#panelRestore').tap();
    assert.equal(await page.locator('#panelRestore').count(), 0);
    // The key does not make any page scroll.
    for (const size of [{width:800,height:1280},{width:1280,height:800},{width:412,height:915}]) {
      await page.setViewportSize(size);
      for (const path of ['/g5', '/avionics', '/single-engine', '/engines']) {
        await page.goto(base+path);
        const fits = await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth);
        assert(fits, path+' scrolls at '+size.width+'x'+size.height);
      }
    }
    assert.deepEqual(errors, []);
    console.log('Panel switcher OK');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
