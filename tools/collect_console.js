const { chromium } = require('playwright');
(async ()=>{
  const url = process.argv[2] || 'http://localhost:8080';
  const out = process.argv[3] || 'public/console_screenshot.png';
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const logs = [];
  page.on('console', msg => {
    logs.push({ type: msg.type(), text: msg.text() });
    console.log('PAGE_LOG', msg.type(), msg.text());
  });
  page.on('pageerror', err => {
    logs.push({ type: 'pageerror', text: err.stack || err.message });
    console.error('PAGE_ERROR', err.stack || err.message);
  });
  try {
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1000);
    await page.screenshot({ path: out });
    console.log('Saved screenshot to', out);
    // print collected logs
    console.log('---COLLECTED_LOGS_START---');
    for (const l of logs) console.log(l.type, l.text);
    console.log('---COLLECTED_LOGS_END---');
  } catch (err){
    console.error('FAILED', err);
    process.exitCode = 2;
  } finally{
    await browser.close();
  }
})();