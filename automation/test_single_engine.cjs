// Single-engine monitor (/single-engine), the engine monitor that used to sit beside the GTN 750.
// Read only; runs against the plugin in X-Plane or its test server (a C172 on port 8750).
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:1280,height:800},hasTouch:true});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const tap = name => page.getByRole('button',{name,exact:true}).tap();
    // Fits every screen shape without scrolling, and nothing spills out of the monitor.
    for (const size of [{width:1280,height:800},{width:800,height:1280},{width:412,height:915},{width:915,height:412},{width:1024,height:768}]) {
      await page.setViewportSize(size);
      await page.goto('http://localhost:8750/single-engine');
      await page.waitForFunction(()=>document.querySelector('[data-engine="rpm"]').textContent!=='—');
      const fit = await page.evaluate(()=>{const r=document.documentElement,m=el('engineMonitor'),b=m.getBoundingClientRect();
        return {page:r.scrollHeight<=innerHeight&&r.scrollWidth<=innerWidth,spill:m.scrollHeight>m.clientHeight+1||m.scrollWidth>m.clientWidth+1,inside:b.bottom<=innerHeight-29&&b.right<=innerWidth};});
      assert.deepEqual(fit,{page:true,spill:false,inside:true},'Monitor does not fit at '+size.width+'x'+size.height);
    }
    assert.equal(await page.locator('#connection').innerText(),'X-Plane · live');
    await page.waitForFunction(()=>document.querySelector('[data-engine="rpm"]').textContent!=='—');
    const fuel=await (await page.request.get('http://localhost:8750/engine')).json();
    if(fuel.flow===null || fuel.flow<0.05)assert.equal(fuel.minutes,null);
    else assert(Math.abs(fuel.minutes-60*fuel.remaining/fuel.flow)<.01);
    await page.evaluate(()=>renderEngine({remaining:0,used:2,flow:0,minutes:null,egt:[1350,1360],cht:[300,302]}));
    assert.equal(await page.locator('[data-engine="remaining"]').innerText(),'0.0');
    assert.equal(await page.locator('[data-engine="minutes"]').innerText(),'—');
    // Near-zero flow (engine stopped) gives thousands of hours: show NA instead.
    await page.evaluate(()=>renderEngine({remaining:50,flow:0.001,minutes:3e6}));
    assert.equal(await page.locator('[data-engine="minutes"]').innerText(),'NA');
    await page.evaluate(()=>renderEngine({remaining:50,flow:15,minutes:200}));
    assert.equal(await page.locator('[data-engine="minutes"]').innerText(),'3:20');
    await page.evaluate(()=>renderEngine({remaining:0,used:2,flow:0,minutes:null,egt:[1350,1360],cht:[300,302]}));
    const temperatures=page.locator('#cylinders tbody tr').first().locator('td');
    assert.equal(await temperatures.count(),2);
    assert.equal(await temperatures.first().evaluate(cell=>cell.style.getPropertyValue('--level')),'50%');
    assert.equal(await page.locator('#cylinders thead th[scope="col"]').count(),2);
    await page.evaluate(()=>renderEngine({oilP:20,egt:[1625],cht:[399,430],limits:{
      oilP:{redLow:20,yellowLow:40,redHigh:115},egt:{redHigh:1625},cht:{yellowHigh:400,redHigh:500}}}));
    assert.equal(await page.locator('[data-engine="oilP"]').getAttribute('data-alert'),'red');
    assert.equal(await page.locator('#cylinders tbody tr').last().locator('td').nth(1).getAttribute('data-alert'),'yellow');
    assert.equal(await page.evaluate(()=>engineAlert(40,{yellowLow:40,redLow:20})), '');
    assert.equal(await page.evaluate(()=>engineAlert(39.9,{yellowLow:40,redLow:20})), 'yellow');
    assert.equal(await page.evaluate(()=>engineAlert(null,{redLow:20})), '');
    // Engine chart: one column per cylinder, fixed scales, hottest cylinders flagged, EGT spread shown.
    await page.evaluate(()=>renderEngine({egt:[1400,1500,1350,1420,1480,1390],cht:[350,420,380,360,370,365],limits:{cht:{yellowHigh:400,redHigh:460}}}));
    assert.equal(await page.locator('#engineChart .cyl').count(),6);
    assert.equal(await page.locator('#engineChart .val.egt[data-hot]').innerText(),'1500');
    assert.equal(await page.locator('#engineChart .val.cht[data-hot]').innerText(),'420');
    assert.equal(await page.locator('#egtDif').innerText(),'DIF 150');
    assert.equal(await page.locator('#engineChart .track.egt').first().evaluate(bar=>bar.style.getPropertyValue('--level')),'57.142857142857146%');
    assert.equal(await page.locator('#engineChart .val.cht').nth(1).getAttribute('data-alert'),'yellow');
    // TIT (turbo engines): a T column after the last cylinder with its own limit line; nothing for a normally aspirated engine.
    assert.equal(await page.locator('#engineChart .tit').count(),0);
    await page.evaluate(()=>renderEngine({rpm:2480,map:41.6,egt:[1400,1500,1350,1420,1480,1390],cht:[350,420,380,360,370,365],tit:[1480],limits:{tit:{redHigh:1650},map:{redHigh:41},rpm:{redHigh:2500}}}));
    assert.equal(await page.locator('#engineChart .cyl').count(),6);
    assert.equal(await page.locator('#engineChart .val.tit').innerText(),'1480');
    assert.equal(await page.locator('#engineChart em.tit').innerText(),'T');
    assert.equal(await page.locator('#engineChart .bars.tit u').innerText(),'1650');
    assert.equal(await page.locator('#engineChart .val.tit').getAttribute('data-alert'),'');
    assert.equal(await page.locator('#engineChart .track.tit').first().evaluate(bar=>bar.style.getPropertyValue('--level')),'64%');
    assert.equal(await page.locator('[data-field="map"] .arcRedNum').textContent(),'41');
    await page.evaluate(()=>renderEngine({egt:[1400,1500],cht:[350,420],tit:[1700,1500],limits:{tit:{redHigh:1650}}}));
    assert.equal(await page.locator('#engineChart .val.tit').count(),2);
    assert.equal(await page.locator('#engineChart .val.tit').first().getAttribute('data-alert'),'red');
    await page.evaluate(()=>renderEngine({egt:[1400,1500],cht:[350,420]}));
    assert.equal(await page.locator('#engineChart .tit').count(),0);
    assert.equal(await page.evaluate(()=>el('engineChart').dataset.tit),'');
    await tap('Limits');assert(await page.getByRole('dialog',{name:'Engine 1 · Model limits'}).isVisible());
    await page.locator('#engineLimits').getByRole('button',{name:'Back'}).tap();
    // Units key: °C and litres on the same readings.
    await page.evaluate(()=>renderEngine({oilT:212,oat:20,flow:10,remaining:20,egt:[1400,1500],cht:[392,302]}));
    await tap('Units');await tap('°C');await tap('Litres');await page.locator('#unitsDialog').getByRole('button',{name:'Done'}).tap();
    assert.equal(await page.locator('[data-engine="oilT"]').innerText(),'100');
    assert.equal(await page.locator('[data-field="oilT"] small').innerText(),'°C');
    assert.equal(await page.locator('[data-engine="oat"]').innerText(),'20');
    assert.equal(await page.locator('[data-engine="flow"]').innerText(),'37.9');
    assert.equal(await page.locator('[data-field="flow"] small').innerText(),'L/h');
    assert.equal(await page.locator('[data-engine="remaining"]').innerText(),'75.7');
    assert.equal(await page.locator('#cylinders tbody tr').last().locator('td').first().innerText(),'200');
    assert.equal(await page.locator('#egtDif').innerText(),'DIF 56');
    await tap('Units');await tap('°F');await tap('US gal');await page.locator('#unitsDialog').getByRole('button',{name:'Done'}).tap();
    assert.equal(await page.locator('[data-engine="oat"]').innerText(),'20');  // OAT stays in °C
    assert.equal(await page.locator('[data-engine="flow"]').innerText(),'10.0');
    assert.deepEqual(errors, []);
    console.log('single engine: ok');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
