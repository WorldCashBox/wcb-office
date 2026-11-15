// Playwright CLI run-code --filename tests/browser_feedback_attachments.js
async (page) => {
 await page.route('**/qa-feedback.js', r => r.fulfill({path:'C:/Users/Dmitry/Dev/wcb/internal/platform/office/apps/web/public/office-feedback.js',contentType:'application/javascript'}));
 await page.evaluate(() => {const foot=document.createElement('div'); foot.className='sidebar__foot';document.body.append(foot);});
 await page.addScriptTag({url:'https://office.worldcashbox.ru/qa-feedback.js'});
 await page.locator('[data-feedback-launcher]').click();
 await page.locator('wcb-feedback textarea').fill('Attachment regression');
 async function insert(kind, color) {
  await page.evaluate(async ({kind,color}) => {
   const canvas=document.createElement('canvas');canvas.width=20;canvas.height=20;
   const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,20,20);
   const blob=await new Promise(resolve=>canvas.toBlob(resolve));
   const transfer=new DataTransfer();transfer.items.add(new File([blob],'qa.png',{type:'image/png'}));
   const root=document.querySelector('wcb-feedback').shadowRoot;
   root.querySelector('textarea').dispatchEvent(kind==='paste' ? new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,composed:true,cancelable:true}) : new DragEvent('drop',{dataTransfer:transfer,bubbles:true,composed:true,cancelable:true}));
  }, {kind,color});
 }
 await insert('paste','red');
 await page.locator('wcb-feedback .image').waitFor({state:'visible'});
 if(await page.locator('wcb-feedback textarea').inputValue()!=='Attachment regression') throw Error('Draft changed');
 await page.locator('wcb-feedback .remove').click();
 await insert('drop','blue');
 await page.locator('wcb-feedback .image').waitFor({state:'visible'});
 const blue=await page.locator('wcb-feedback canvas').evaluate(c=>c.getContext('2d').getImageData(1,1,1,1).data[2]);
 if(blue!==255) throw Error('Dropped image missing');
 await page.evaluate(()=>{
  const t=new DataTransfer();t.setData('text/plain','ordinary text');
  const event=new ClipboardEvent('paste',{clipboardData:t,bubbles:true,composed:true,cancelable:true});
  document.querySelector('wcb-feedback').shadowRoot.querySelector('textarea').dispatchEvent(event);
  if(event.defaultPrevented) throw Error('Text paste blocked');
 });
 await page.evaluate(()=>{
  const t=new DataTransfer();t.items.add(new File(['bad'],'qa.pdf',{type:'application/pdf'}));
  document.querySelector('wcb-feedback').shadowRoot.querySelector('textarea').dispatchEvent(new DragEvent('drop',{dataTransfer:t,bubbles:true,composed:true,cancelable:true}));
 });
 await page.locator('wcb-feedback .status').filter({hasText:'PNG'}).waitFor();
 if(!await page.locator('wcb-feedback .image').isVisible()) throw Error('Invalid file removed previous image');
 await page.route('**/api/v1/feedback',async route=>{
  const data=route.request().postDataJSON();
  if(!data.screenshot?.startsWith('data:image/png;base64,')) throw Error('Attachment missing from submission');
  await route.fulfill({status:201,body:'{}'});
 });
 await page.locator('wcb-feedback button[type=submit]').click();
 await page.locator('wcb-feedback .status').filter({hasText:'Комментарий отправлен.'}).waitFor();
}
