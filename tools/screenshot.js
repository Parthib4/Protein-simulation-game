const { chromium } = require('playwright');

(async ()=>{
  const url = process.argv[2] || 'http://localhost:8080';
  const out = process.argv[3] || 'public/screenshot.png';
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  try {
    await page.goto(url, { waitUntil: 'networkidle' });
    // wait a bit for three.js to render demo
    await page.waitForTimeout(800);
    await page.screenshot({ path: out, fullPage: false });
    console.log('Saved screenshot to', out);
  } catch (err){
    console.error('Screenshot failed:', err);
    process.exitCode = 2;
  } finally{
    await browser.close();
  }
})();
