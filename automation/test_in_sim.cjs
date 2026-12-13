// The GTN 750 as X-Plane shows it in the cockpit (/in-sim, bezel.js), on the plugin's test server on port 8750: the unit fills
// the page, the screen sits where plugin/src/unit.h cuts it out, and the keys and knobs work from the pop-up and from 3D.
// It tunes the test server's radios. GTN_SHOTS=<folder> saves pictures.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const base = 'http://localhost:8750';
(async () => {
  if (!process.env.GTN_TEST_SERVER) throw new Error('This test tunes the radios: run it on the test server (GTN_TEST_SERVER=1).');
  const browser = await chromium.launch(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'});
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
    const active = r => page.locator('[data-active="'+r+'"] strong').first().innerText();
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

    // The same numbers as plugin/src/unit.h and art/3d/layout.py, at any size of the page.
    for (const [width, height] of [[840, 808], [1260, 1212], [1680, 1616]]) {
      await page.setViewportSize({width, height});
      await page.waitForTimeout(100);
      const k = width/840, box = await page.locator('.display').boundingBox();
      for (const [got, want] of [[box.x, 106], [box.y, 50], [box.width, 600], [box.height, 708]]) assert(Math.abs(got - want*k) < 1, 'screen at '+width+': '+JSON.stringify(box));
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
    assert.equal(await active('com1'), '122.800');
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
    assert.deepEqual(errors, []);
    console.log('In-sim GTN 750: layout, keys, knobs, power and 3D messages OK');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
