async (page) => {
 await page.evaluate(() => { const foot=document.createElement('div'); foot.className='sidebar__foot'; document.body.append(foot); });
 await page.route('**/qa-feedback.js', route => route.fulfill({path:'apps/web/public/office-feedback.js',contentType:'application/javascript'})); await page.addScriptTag({url:'https://office.worldcashbox.ru/qa-feedback.js'});
 const button=page.locator('[data-feedback-launcher]'); await button.waitFor();
 if(await page.locator('wcb-feedback').locator('button.launcher').count()) throw Error('Floating launcher remains');
 await button.click(); await page.locator('wcb-feedback textarea').fill('QA');
 await page.evaluate(() => {
  const canvas=document.createElement('canvas'); canvas.width=400; canvas.height=200;
  const ctx=canvas.getContext('2d'); ctx.fillStyle='red'; ctx.fillRect(0,0,400,200);
  window.qaCaptureCanvas=canvas; window.qaTimer=setInterval(()=>ctx.fillRect(0,0,400,200),50);
  navigator.mediaDevices.getDisplayMedia=async()=>canvas.captureStream(30);
 });
 await page.locator('wcb-feedback .capture').click();
 await page.locator('wcb-feedback .capture-ready').waitFor({state:'visible'});
 if(await page.locator('wcb-feedback .image').isVisible()) throw Error('Captured before confirmation');
 await page.evaluate(()=>{const c=window.qaCaptureCanvas;const ctx=c.getContext('2d');ctx.fillStyle='green';ctx.fillRect(0,0,400,200);});
 await page.locator('wcb-feedback .take').click();
 await page.locator('wcb-feedback .image').waitFor({state:'visible'});
 const pixel=await page.locator('wcb-feedback canvas').evaluate(c=>Array.from(c.getContext('2d').getImageData(20,20,1,1).data));
 if(pixel[1]!==128||pixel[0]!==0) throw Error('Stale frame captured');
 await page.locator('wcb-feedback .remove').click();
 await page.locator('wcb-feedback .capture').click();
 await page.locator('wcb-feedback .cancel-capture').click();
 await page.locator('wcb-feedback dialog').waitFor({state:'visible'});
 if(await page.locator('wcb-feedback textarea').inputValue()!=='QA') throw Error('Lost draft');
 await page.evaluate(()=>clearInterval(window.qaTimer));
}