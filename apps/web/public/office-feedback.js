/* Shared Office widget. No framework dependency; safe to embed in module shells. */
(() => {
  if (document.querySelector('wcb-feedback')) return;
  const script = document.currentScript;
  const endpoint = new URL('/api/v1/feedback', script.src).href;
  const module = script.dataset.module || location.hostname;
  const host = document.createElement('wcb-feedback');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    :host{font:14px/1.5 var(--font,system-ui,sans-serif);color:var(--ink,#1e293b);--line:var(--input-border,#cbd5c0)}
    *{box-sizing:border-box}button,input,textarea{font:inherit}button{min-height:44px;padding:8px 14px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);cursor:pointer}
    button:hover{background:var(--nav-hover)}button:focus-visible,textarea:focus-visible,a:focus-visible{outline:3px solid var(--brand-600,#65a30d);outline-offset:2px}button:disabled{opacity:.6;cursor:wait}
    dialog{font:inherit;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:var(--radius,10px);padding:24px;width:min(620px,calc(100vw - 24px));max-height:90dvh;overflow:auto}dialog::backdrop{background:#0006}
    h2{font-size:20px;margin:0}p{margin:12px 0}.head,.actions{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}.actions{margin-top:16px;justify-content:flex-start}
    textarea{display:block;width:100%;min-height:110px;resize:vertical;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:10px;margin-top:6px}
    blockquote{margin:12px 0;padding:8px 12px;border-left:3px solid var(--brand-600);max-height:100px;overflow:auto;white-space:pre-wrap}canvas{display:block;width:100%;height:auto;touch-action:none;border:1px solid var(--line);margin-top:12px;cursor:crosshair}
    .primary{background:var(--btn-primary-bg);color:var(--btn-primary-fg);border-color:var(--btn-primary-bg)}.primary:hover{background:var(--btn-primary-bg-hover)}small{display:block;color:var(--muted);overflow-wrap:anywhere}a{color:inherit}[hidden]{display:none!important}
    .capture-ready{position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:1000;padding:16px;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:var(--radius);width:min(460px,calc(100vw - 24px))}
  </style>
  <div class="capture-ready" hidden><p>Когда окно выбора закроется, нажмите «Сделать снимок».</p><div class="actions"><button type="button" class="take primary">Сделать снимок</button><button type="button" class="cancel-capture">Отмена</button></div></div>
  <dialog aria-labelledby="feedback-title"><form>
    <div class="head"><h2 id="feedback-title">Оставить комментарий</h2><button type="button" class="close" aria-label="Закрыть">✕</button></div>
    <p>Что стоит исправить или изменить?</p>
    <small class="context"></small><blockquote hidden></blockquote>
    <label>Комментарий<textarea required maxlength="5000"></textarea></label>
    <div class="actions"><button type="button" class="capture">Снимок экрана</button><button type="button" class="upload">Прикрепить снимок</button></div>
    <input type="file" accept="image/png,image/jpeg,image/webp" hidden>
    <section hidden class="image"><p>Обведите на снимке то, о чём пишете.</p><canvas aria-label="Снимок с возможностью рисовать пометки" role="img"></canvas>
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
  // Mount inside the shared navigation, including drawers created after load.
  const mountLaunchers = () => {
    document.querySelectorAll('.sidebar__foot, .sidebar-drawer').forEach(slot => {
      if (slot.querySelector('[data-feedback-launcher]')) return;
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'sidebar-mode';
      button.title = 'Оставить комментарий';
      button.setAttribute('aria-label', 'Оставить комментарий');
      button.dataset.feedbackLauncher = 'true';
      button.style.cssText = 'width:36px;height:36px;min-height:36px;padding:0;display:grid;place-items:center;align-self:flex-start;flex-shrink:0;margin-bottom:4px';
      button.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m15 4 5 5M4 20l5-1L20 8a2 2 0 0 0-5-5L4 14z"/><path d="M4 20h16"/></svg>';
      button.onmousedown = event => event.preventDefault();
      button.onclick = open;
      if (slot.matches('.sidebar__foot')) slot.prepend(button);
      else { button.style.marginTop = 'auto'; slot.append(button); }
    });
  };
  mountLaunchers();
  new MutationObserver(mountLaunchers).observe(document.body, {childList:true,subtree:true});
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
    dialog.close();
    try {
      captureStream = await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
      const video = document.createElement('video'); video.srcObject = captureStream; video.muted = true; await video.play();
      // Explicit confirmation comes AFTER the native picker closes. Never use
      // its first video frame, which can still contain the OS picker animation.
      $('.capture-ready').hidden = false;
      $('.take').focus();
      await new Promise((resolve, reject) => {
        const cleanup = () => { $('.take').onclick = null; $('.cancel-capture').onclick = null; captureStream?.getVideoTracks().forEach(track => { track.onended = null; }); };
        $('.take').onclick = () => { cleanup(); resolve(); };
        $('.cancel-capture').onclick = () => { cleanup(); reject(new Error('cancelled')); };
        captureStream.getVideoTracks().forEach(track => { track.onended = () => { cleanup(); reject(new Error('ended')); }; });
      });
      $('.capture-ready').hidden = true;
      await new Promise(resolve => setTimeout(resolve, 350));
      if (video.requestVideoFrameCallback) await new Promise(resolve => {
        const timeout = setTimeout(resolve, 1000);
        video.requestVideoFrameCallback(() => { clearTimeout(timeout); resolve(); });
      });
      const buffer = document.createElement('canvas'); buffer.width = video.videoWidth; buffer.height = video.videoHeight;
      buffer.getContext('2d').drawImage(video,0,0);
      await loadImage(buffer.toDataURL('image/png'));
      video.srcObject = null; status('Проверьте снимок перед отправкой.');
    } catch { status('Снимок не сделан. Можно прикрепить файл или отправить только текст.'); }
    finally { $('.capture-ready').hidden = true; captureStream?.getTracks().forEach(track => track.stop()); captureStream = null; dialog.showModal(); }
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
    if (screenshot && screenshot.length > 2_666_690) { status('Снимок больше 2 МБ. Уменьшите его или отправьте комментарий без снимка.'); return; }
    busy = true; $('.primary').disabled = true; status('Отправляем…');
    try {
      const sourceModule = module === 'office' ? (new URL(page).pathname.split('/')[1] || 'office') : module;
      const response = await fetch(endpoint, {method:'POST',credentials:'include',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json'},body:JSON.stringify({message,page_url:page,module:sourceModule,selection,screenshot})});
      if (!response.ok) {
        status(response.status === 401 ? 'Войдите в офис и отправьте комментарий ещё раз.' : 'Не удалось отправить комментарий. Текст остался в форме. Попробуйте ещё раз.');
        return;
      }
      $('textarea').value = ''; image = null; $('.image').hidden = true;
      status('Комментарий отправлен.');
    } catch { status('Не удалось отправить комментарий. Текст остался в форме. Попробуйте ещё раз.'); }
    finally { busy = false; $('.primary').disabled = false; }
  };
})();
