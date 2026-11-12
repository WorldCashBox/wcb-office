/* Shared Office widget. No framework dependency; safe to embed in module shells. */
(() => {
  if (document.querySelector('wcb-feedback')) return;
  const script = document.currentScript;
  const endpoint = new URL('/api/v1/feedback', script.src).href;
  const module = script.dataset.module || location.hostname;
  const host = document.createElement('wcb-feedback');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    :host{font:14px/1.5 system-ui,sans-serif;color:#202820;--surface:#fff;--ink:#202820;--line:#b9c3b7}
    @media(prefers-color-scheme:dark){:host{--surface:#222b23;--ink:#edf2eb;--line:#748171}}
    :host([data-theme=light]){--surface:#fff;--ink:#202820;--line:#b9c3b7}
    :host([data-theme=dark]){--surface:#222b23;--ink:#edf2eb;--line:#748171}
    *{box-sizing:border-box}button,input,textarea{font:inherit}button{min-height:44px;padding:8px 14px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);cursor:pointer}
    button:hover{filter:brightness(.94)}button:focus-visible,textarea:focus-visible,a:focus-visible{outline:3px solid #658d47;outline-offset:2px}button:disabled{opacity:.6;cursor:wait}
    .launcher{position:fixed;bottom:18px;right:18px;z-index:1000;box-shadow:0 2px 8px #0002;width:48px;height:48px;padding:11px;display:grid;place-items:center}
    dialog{font:14px/1.5 system-ui,sans-serif;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:22px;width:min(620px,calc(100vw - 24px));max-height:90dvh;overflow:auto}dialog::backdrop{background:#0006}
    h2{font-size:20px;margin:0}p{margin:12px 0}.head,.actions{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}.actions{margin-top:16px;justify-content:flex-start}
    textarea{display:block;width:100%;min-height:110px;resize:vertical;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:10px;margin-top:6px}
    blockquote{margin:12px 0;padding:8px 12px;border-left:3px solid #658d47;max-height:100px;overflow:auto;white-space:pre-wrap}canvas{display:block;width:100%;height:auto;touch-action:none;border:1px solid var(--line);margin-top:12px;cursor:crosshair}
    .primary{background:#365b29;color:#fff;border-color:#365b29}small{display:block;overflow-wrap:anywhere}a{color:inherit}[hidden]{display:none!important}
  </style>
  <button class="launcher" type="button" aria-label="Дать комментарий" title="Дать комментарий"><svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H8l-5 3V7.5A4.5 4.5 0 0 1 7.5 3h8A4.5 4.5 0 0 1 20 7.5z"/><path d="M7 8h9M7 12h6"/></svg></button>
  <dialog aria-labelledby="feedback-title"><form>
    <div class="head"><h2 id="feedback-title">Дать комментарий</h2><button type="button" class="close" aria-label="Закрыть">✕</button></div>
    <p>Что не так или что хочется улучшить?</p>
    <small class="context"></small><blockquote hidden></blockquote>
    <label>Комментарий<textarea required maxlength="5000"></textarea></label>
    <div class="actions"><button type="button" class="capture">Сделать снимок</button><button type="button" class="upload">Прикрепить снимок</button></div>
    <input type="file" accept="image/png,image/jpeg,image/webp" hidden>
    <section hidden class="image"><p>Обведите нужное место пальцем или мышью.</p><canvas aria-label="Снимок: нарисуйте пометку" role="img"></canvas>
    <div class="actions"><button type="button" class="undo">Убрать пометки</button><button type="button" class="remove">Удалить снимок</button></div></section>
    <p role="status" aria-live="polite" class="status"></p>
    <div class="actions"><button class="primary" type="submit">Отправить комментарий</button><a class="inbox">Мои комментарии</a></div>
  </form></dialog>`;
  document.body.append(host);
  const syncTheme = () => { host.dataset.theme = document.documentElement.dataset.theme || ''; };
  syncTheme();
  new MutationObserver(syncTheme).observe(document.documentElement, {attributes:true,attributeFilter:['data-theme']});
  const $ = s => root.querySelector(s);
  const dialog = $('dialog'), canvas = $('canvas'), ctx = canvas.getContext('2d');
  $('.inbox').href = new URL('/feedback', script.src).href;
  let selection = '', page = '', image = null, drawing = false, busy = false, captureStream = null;
  const status = text => { $('.status').textContent = text; };
  const open = () => {
    selection = String(window.getSelection() || '').slice(0, 2000);
    page = location.origin + location.pathname;
    $('.context').textContent = page;
    $('blockquote').textContent = selection;
    $('blockquote').hidden = !selection;
    status(''); dialog.showModal(); $('textarea').focus();
  };
  $('.launcher').onclick = open;
  $('.launcher').onmousedown = event => event.preventDefault();
  $('.close').onclick = () => { if (!busy) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  async function loadImage(src) {
    const img = new Image(); img.src = src; await img.decode();
    const ratio = Math.min(1, 1600 / Math.max(img.width, img.height));
    canvas.width = Math.round(img.width * ratio); canvas.height = Math.round(img.height * ratio);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    $('.image').hidden = false;
  }
  $('.upload').onclick = () => $('input').click();
  $('input').onchange = async event => {
    const file = event.target.files[0]; if (!file) return;
    if (file.size > 10_000_000 || !['image/png','image/jpeg','image/webp'].includes(file.type)) { status('Выберите PNG, JPEG или WebP до 10 МБ.'); return; }
    const url = URL.createObjectURL(file);
    try { await loadImage(url); status(''); } catch { status('Не удалось открыть снимок. Выберите другой файл.'); }
    finally { URL.revokeObjectURL(url); $('input').value = ''; }
  };
  $('.capture').hidden = !navigator.mediaDevices?.getDisplayMedia;
  $('.capture').onclick = async () => {
    dialog.close(); $('.launcher').hidden = true;
    try {
      captureStream = await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
      const video = document.createElement('video'); video.srcObject = captureStream; video.muted = true; await video.play();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const buffer = document.createElement('canvas'); buffer.width = video.videoWidth; buffer.height = video.videoHeight;
      buffer.getContext('2d').drawImage(video,0,0);
      await loadImage(buffer.toDataURL('image/png'));
      video.srcObject = null; status('Проверьте снимок перед отправкой.');
    } catch { status('Снимок не сделан. Можно прикрепить файл или отправить только текст.'); }
    finally { captureStream?.getTracks().forEach(track => track.stop()); captureStream = null; $('.launcher').hidden = false; dialog.showModal(); }
  };
  const point = event => { const r = canvas.getBoundingClientRect(); return [(event.clientX-r.left)*canvas.width/r.width,(event.clientY-r.top)*canvas.height/r.height]; };
  canvas.onpointerdown = event => { drawing = true; canvas.setPointerCapture(event.pointerId); ctx.beginPath(); ctx.moveTo(...point(event)); };
  canvas.onpointermove = event => { if (!drawing) return; ctx.strokeStyle='#dc2626'; ctx.lineWidth=4; ctx.lineCap='round'; ctx.lineTo(...point(event)); ctx.stroke(); };
  canvas.onpointerup = canvas.onpointercancel = () => { drawing = false; };
  $('.undo').onclick = () => { if (image) ctx.putImageData(image,0,0); };
  $('.remove').onclick = () => { image = null; $('.image').hidden = true; };
  $('form').onsubmit = async event => {
    event.preventDefault(); if (busy) return;
    const message = $('textarea').value.trim(); if (!message) { status('Напишите комментарий.'); return; }
    const screenshot = image ? canvas.toDataURL('image/png') : null;
    if (screenshot && screenshot.length > 2_666_690) { status('Снимок слишком большой. Прикрепите меньший файл или удалите его.'); return; }
    busy = true; $('.primary').disabled = true; status('Отправляем…');
    try {
      const sourceModule = module === 'office' ? (new URL(page).pathname.split('/')[1] || 'office') : module;
      const response = await fetch(endpoint, {method:'POST',credentials:'include',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json'},body:JSON.stringify({message,page_url:page,module:sourceModule,selection,screenshot})});
      if (!response.ok) throw new Error(response.status === 401 ? 'Войдите в офис, затем отправьте комментарий ещё раз.' : 'Не удалось отправить. Текст сохранён в форме, попробуйте ещё раз.');
      $('textarea').value = ''; image = null; $('.image').hidden = true;
      status('Комментарий отправлен. Он доступен в разделе «Мои комментарии».');
    } catch (error) { status(error.message || 'Не удалось отправить. Попробуйте ещё раз.'); }
    finally { busy = false; $('.primary').disabled = false; }
  };
})();
