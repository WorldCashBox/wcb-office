const MARKUP = "<div class=\"app\">\n  <aside class=\"side\">\n    <div class=\"brand\"><div class=\"logo\">WC</div><span>WorldCashbox CRM</span></div>\n    <nav class=\"nav\" id=\"nav\"></nav>\n    <div class=\"foot\" id=\"sideFoot\"></div>\n  </aside>\n  <main class=\"main\">\n    <div class=\"top\">\n      <button class=\"btn ghost mob-only\" id=\"menuBtn\" aria-label=\"\u041c\u0435\u043d\u044e\">\u2630</button>\n      <h1 id=\"title\">\u0412\u043e\u0440\u043e\u043d\u043a\u0430</h1>\n      <span class=\"clock\" id=\"clock\" title=\"\u0412\u043d\u0443\u0442\u0440\u0435\u043d\u043d\u0438\u0435 \u0447\u0430\u0441\u044b CRM. \u041a\u043d\u043e\u043f\u043a\u0430 \u00ab\u0421\u0434\u0432\u0438\u043d\u0443\u0442\u044c\u00bb \u0434\u0432\u0438\u0433\u0430\u0435\u0442 \u0432\u0440\u0435\u043c\u044f, \u0447\u0442\u043e\u0431\u044b \u043f\u0440\u043e\u0432\u0435\u0440\u0438\u0442\u044c \u0442\u0430\u0439\u043c\u0435\u0440\u044b.\"></span>\n      <span id=\"ffWrap\" style=\"display:inline-flex;gap:0\"><select id=\"ffSel\" class=\"btn sm\" style=\"border-radius:8px 0 0 8px;border-right:0\" title=\"\u041d\u0430 \u0441\u043a\u043e\u043b\u044c\u043a\u043e \u0441\u0434\u0432\u0438\u043d\u0443\u0442\u044c \u0432\u043d\u0443\u0442\u0440\u0435\u043d\u043d\u0438\u0435 \u0447\u0430\u0441\u044b\"><option value=\"1\">+1 \u0434\u0435\u043d\u044c</option><option value=\"7\">+7 \u0434\u043d\u0435\u0439</option><option value=\"30\">+30 \u0434\u043d\u0435\u0439</option></select><button class=\"btn sm\" id=\"ffBtn\" style=\"border-radius:0 8px 8px 0\" title=\"\u0421\u0434\u0432\u0438\u043d\u0443\u0442\u044c \u0432\u0440\u0435\u043c\u044f \u0438 \u043f\u0440\u043e\u0433\u043d\u0430\u0442\u044c \u0442\u0430\u0439\u043c\u0435\u0440\u044b\">\u0421\u0434\u0432\u0438\u043d\u0443\u0442\u044c</button></span>\n      <button class=\"btn\" id=\"simCallBtn\"><span class=\"bl\">\u0417\u0432\u043e\u043d\u043e\u043a</span></button>\n      <button class=\"btn pri\" id=\"simLeadBtn\"><span class=\"bl\">\u0412\u0445\u043e\u0434\u044f\u0449\u0438\u0439 \u043b\u0438\u0434</span></button>\n    </div>\n    <div class=\"content\" id=\"content\"></div>\n  </main>\n</div>\n\n<div class=\"overlay\" id=\"overlay\"></div>\n<div class=\"drawer\" id=\"drawer\"></div>\n<div class=\"modal\" id=\"modal\"><div class=\"mbox\" id=\"mbox\"></div></div>\n<div class=\"toast\" id=\"toast\"></div>\n<div id=\"sideOverlay\"></div>\n<nav id=\"bnav\"></nav>";
"use strict";
/* ============================ CONFIG: WorldCashbox ============================ */
const STAGES = [
  {id:'new',      name:'Новое обращение',        auto:true},
  {id:'qual',     name:'Квалификация',           auto:true},
  {id:'solution', name:'Подбор решения / демо',  auto:true},
  {id:'proposal', name:'КП отправлено',          auto:true},
  {id:'invoice',  name:'Счёт / договор',         auto:true},
  {id:'deploy',   name:'Оплачено · внедрение',   auto:true},
  {id:'won',      name:'Запущено · на сервисе',  auto:true},
  {id:'ticket',   name:'Техподдержка',           auto:true},
  {id:'lost',     name:'Отказ',                  auto:true},
];
const STAGE = Object.fromEntries(STAGES.map((s,i)=>[s.id,{...s,i}]));
const CH = {max:{n:'MAX',s:'MX'},tg:{n:'Telegram',s:'TG'},wa:{n:'WhatsApp',s:'WA'},site:{n:'Сайт',s:'WWW'},call:{n:'Телефон',s:'ТЛ'},base:{n:'Постоянный клиент',s:'ПК'}};
const DIRS = ['Кассы и оборудование','Эвотор','СБИС лицензии (Saby)','Digital: CRM, боты, ИИ','Сервис и техподдержка'];
/** Темы сделки из клиента: чек-лист менеджеру + шаблон названия задачи инженерии. */
const DEAL_TOPICS = [
  {id:'rereg', n:'Перерегистрация ККТ', dir:'Кассы и оборудование', engKind:'reregistration',
    titleTpl:'Перерегистрация ККТ · {company}',
    ask:['Карточка / выписка ЕГРЮЛ или ЕГРИП','КЭП руководителя','Причина перерегистрации','Адрес установки кассы','Заводской № и РНМ кассы']},
  {id:'reg', n:'Регистрация ККТ', dir:'Кассы и оборудование', engKind:'registration',
    titleTpl:'Регистрация ККТ · {company}',
    ask:['Карточка предприятия / ИНН','КЭП руководителя','Адрес установки','Модель кассы и ФН','Договор с ОФД']},
  {id:'repair', n:'Ремонт оборудования', dir:'Кассы и оборудование', engKind:'repair',
    titleTpl:'Ремонт · {company}',
    ask:['Что сломалось / текст ошибки','Модель и заводской №','Адрес выезда или «в офис»','Контакт на точке']},
  {id:'diag', n:'Диагностика', dir:'Кассы и оборудование', engKind:'diagnostics',
    titleTpl:'Диагностика · {company}',
    ask:[
      {id:'power_on', q:'Касса включается?'},
      {id:'remote_ok', q:'Можно удаленно подключиться?'},
      {id:'model', q:'Модель кассы'},
      {id:'bring_office', q:'Можно ли привезти в офис'},
    ]},
  {id:'saby_lic', n:'СБИС: лицензии / ЭДО', dir:'СБИС лицензии (Saby)', engKind:'repair',
    titleTpl:'СБИС · {company}',
    ask:['ИНН и кабинет Saby','Какой продукт / срок','КЭП при необходимости']},
  {id:'support', n:'Техподдержка / выезд', dir:'Сервис и техподдержка', engKind:'repair',
    titleTpl:'Сервис · {company}',
    ask:['Описание проблемы','Адрес','Контакт на месте','На договоре сопровождения?']},
  {id:'site', n:'Сайт', dir:'Digital: CRM, боты, ИИ', dept:'development',
    titleTpl:'Сайт · {company}',
    ask:['Какой сайт нужен','Есть ли текущий сайт','Срок']},
  {id:'crmapp', n:'CRM', dir:'Digital: CRM, боты, ИИ', dept:'development',
    titleTpl:'CRM · {company}',
    ask:['Какая CRM нужна','Сколько сотрудников','Что должно попадать в CRM']},
  {id:'bot', n:'Чат-бот', dir:'Digital: CRM, боты, ИИ', dept:'development',
    titleTpl:'Чат-бот · {company}',
    ask:['Где бот: MAX, Telegram или сайт','Что бот должен делать','Срок']},
  {id:'aiasst', n:'ИИ-ассистент', dir:'Digital: CRM, боты, ИИ', dept:'development',
    titleTpl:'ИИ · {company}',
    ask:['Какая задача у ассистента','Где он будет работать','Срок']},
  {id:'other', n:'Другое', dir:'', engKind:'repair',
    titleTpl:'Работы · {company}',
    ask:['Кратко суть задачи','Какие документы уже есть','Срок']},
];
const TOPIC = Object.fromEntries(DEAL_TOPICS.map(t=>[t.id,t]));
function askDefs(t){
  if(!t) return [];
  return (t.ask||[]).map((x,i)=>{
    if(x && typeof x==='object' && (x.q||x.label)) return {id:String(x.id||'q'+i), q:String(x.q||x.label||'')};
    return {id:'q'+i, q:String(x||'')};
  }).filter(x=>x.q);
}
function clientAskFormHtml(topicId, answers){
  const items=askDefs(topicById(topicId));
  if(!items.length) return '';
  const ans=answers&&typeof answers==='object'?answers:{};
  return `<h3>Запросить у клиента</h3><p class="small muted" style="margin:4px 0 8px">Все поля обязательны. Без них сделку не создаём.</p>${
    items.map(it=>`<div class="fld" style="margin-top:6px"><label>${esc(it.q)} <span style="color:var(--bad)">*</span></label><input type="text" class="client-ask-inp" data-ask-id="${esc(it.id)}" value="${esc(ans[it.id]||'')}" required placeholder="Обязательно"></div>`).join('')
  }`;
}
function readClientAnswers(container, topicId){
  const root=typeof container==='string'?document.querySelector(container):(container||null);
  const o={};
  if(!root) return o;
  askDefs(topicById(topicId)).forEach(it=>{
    const inp=root.querySelector(`[data-ask-id="${CSS.escape(it.id)}"]`);
    if(inp) o[it.id]=(inp.value||'').trim();
  });
  return o;
}
function requireClientAnswers(container, topicId){
  const root=typeof container==='string'?document.querySelector(container):(container||null);
  const defs=askDefs(topicById(topicId));
  for(const it of defs){
    const inp=root && root.querySelector(`[data-ask-id="${CSS.escape(it.id)}"]`);
    const value=inp ? (inp.value||'').trim() : '';
    if(!value){
      if(inp){ inp.focus(); inp.classList.add('ask-miss'); }
      toast('Заполните: '+it.q);
      return false;
    }
    if(inp) inp.classList.remove('ask-miss');
  }
  return true;
}
const WRITE_CHS = ['max','tg','wa'];
function outboundVia(l){
  if(!l) return '';
  if(WRITE_CHS.includes(l.replyVia)) return l.replyVia;
  if(WRITE_CHS.includes(l.channel)) return l.channel;
  if(String(l.phone||'').replace(/\D/g,'').length>=10) return 'max';
  return '';
}
function pinOutbound(l, via){
  l.replyVia=via;
  const book=(l.replyHandles && typeof l.replyHandles==='object')?l.replyHandles:{};
  if(book[via]) l.handle=book[via];
  if(l.channel!==via){
    if(l.channel==='base'||l.channel==='site'||l.channel==='call') l.sourceChannel=l.sourceChannel||l.channel;
    l.channel=via;
  }
}
async function previewOffer(leadId, kind){
  const l=S.leads.find(x=>x.id===leadId);
  if(!l) return;
  const items=((l.docs&&l.docs.items)||[]).filter(it=>String(it.name||'').trim() && Number(String(it.price).replace(/\s/g,'').replace(',','.'))>0);
  if(!items.length){ toast('В подборе решения нет позиций с ценой'); return; }
  const title=kind==='invoice'?'Счёт':'Коммерческое предложение';
  openModal(`<h2>${title}</h2><div class="small muted" id="docWait">Собираю файл…</div><div class="mrow"><button class="btn" id="mNo" type="button">Закрыть</button></div>`);
  $('#mNo').onclick=closeModal;
  try{
    const r=await deskFetch('/api/v1/desk/crm/leads/'+encodeURIComponent(leadId)+'/offer-pdf',{
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({kind, items}),
    });
    const data=await r.json().catch(()=>({}));
    if(!r.ok){ toast(typeof data.detail==='string'?data.detail:'Не удалось собрать PDF'); closeModal(); return; }
    const file=await deskFetch(data.url);
    if(!file.ok){ toast('Файл не открылся'); closeModal(); return; }
    const blobUrl=URL.createObjectURL(await file.blob());
    const box=$('#mbox');
    box.style.width='min(920px,100%)';
    box.style.maxWidth='920px';
    box.innerHTML=`<h2>${esc(data.name||title)}</h2><iframe class="doc-frame" src="${blobUrl}" title="${esc(title)}"></iframe><div class="mrow"><button class="btn" id="mNo" type="button">Закрыть</button><button class="btn pri" id="docSend" type="button">Отправить</button></div>`;
    const drop=()=>{ URL.revokeObjectURL(blobUrl); closeModal(); };
    $('#mNo').onclick=drop;
    $('#docSend').onclick=()=>{
      const lead=clone(S.leads.find(x=>x.id===leadId));
      if(!lead){ drop(); return; }
      const via=outboundVia(lead);
      if(via) pinOutbound(lead, via);
      const sum=items.reduce((s,it)=>s+(Number(it.qty)||1)*(Number(String(it.price).replace(/\s/g,'').replace(',','.'))||0),0);
      const text=`${title} № ${data.number} от ${data.date}${sum?' · '+money(sum):''}`;
      const msg=addMsg(lead,'manager',text,{deliver:true, who:(PLATFORM_AUTH&&PLATFORM_AUTH.full_name)||lead.takenBy||lead.owner||'Менеджер', file:data.url, fileName:data.name|| (title+'.pdf')});
      lead.unread=false;
      saveLead(lead);
      if(via) afterLeadSaved(lead.id).then(ok=>{ if(ok) sendLeadOutbound(lead.id, msg.id); });
      drop();
    };
  }catch(e){
    toast('Не удалось собрать PDF');
    closeModal();
  }
}
function formatClientAnswersBlock(l){
  const defs=askDefs(topicById(l.topic));
  if(!defs.length) return '';
  const ans=l.clientAnswers&&typeof l.clientAnswers==='object'?l.clientAnswers:{};
  return defs.map(d=>{
    const v=(ans[d.id]||'').trim();
    return v?`${d.q}: ${v}`:'';
  }).filter(Boolean).join('\n');
}
function clientAnswersFilled(l){
  const ans=l.clientAnswers||{};
  return askDefs(topicById(l.topic)).some(d=>(ans[d.id]||'').trim());
}
const PIPE_COL_LIMIT = 40;
const PIPE_COL_STEP = 40;
/** Extra cards per stage beyond PIPE_COL_LIMIT («Ещё N»). */
const PIPE_MORE = {};
/** First paint shows a short column so the funnel appears before the rest of the cards. */
let pipeFirstPaint = true;
function pipeColLimit(stageId){
  const base = pipeFirstPaint ? Math.min(12, PIPE_COL_LIMIT) : PIPE_COL_LIMIT;
  return base + (PIPE_MORE[stageId]|0);
}
const DIR_SHORT = {'Кассы и оборудование':'Кассы','Эвотор':'Эвотор','СБИС лицензии (Saby)':'Saby','Digital: CRM, боты, ИИ':'Digital','Сервис и техподдержка':'Сервис'};
const isKassa = l=>['Кассы и оборудование','Эвотор'].includes(l.direction);
const isDigital = l=>l.direction==='Digital: CRM, боты, ИИ';
function isDevLead(l){
  if(!l) return false;
  if(isDigital(l)) return true;
  const t=TOPIC[l.topic];
  return !!(t && t.dept==='development');
}
function topicFitsDirection(topicId, dir){
  const t=TOPIC[topicId];
  if(!t || !dir) return true;
  if(dir==='Digital: CRM, боты, ИИ') return !t.dir || t.dir===dir || t.id==='other';
  if(t.dept==='development') return false;
  return !t.dir || t.dir===dir;
}
function topicForDirection(topicId, dir){
  if(topicFitsDirection(topicId, dir)) return topicId || 'other';
  if(dir==='Digital: CRM, боты, ИИ') return 'other';
  return topicId || 'other';
}
function leadFiles(l){ return Array.isArray(l&&l.files)?l.files.filter(f=>f&&f.id&&f.name):[]; }
function leadFilesNote(l){
  const rows=leadFiles(l);
  if(!rows.length) return '';
  return 'Файлы сделки:\n'+rows.map(f=>'- '+f.name+': /api/v1/desk/crm/leads/'+l.id+'/files/'+f.id).join('\n');
}
function rememberAiCorrection(l, kind, original, corrected){
  const from=String(original||'').trim(), to=String(corrected||'').trim();
  if(!to || from===to) return;
  l.aiCorrections=Array.isArray(l.aiCorrections)?l.aiCorrections:[];
  l.aiCorrections.push({kind, original:from.slice(0,2000), corrected:to.slice(0,2000), ts:now()});
  if(l.aiCorrections.length>20) l.aiCorrections=l.aiCorrections.slice(-20);
  const auth=platformAuth();
  if(!auth) return;
  void deskFetch('/api/v1/desk/crm/ai-corrections',{
    method:'POST', headers:platformHeaders(auth),
    body:JSON.stringify({kind, original:from, corrected:to, leadId:l.id}),
  }).catch(()=>{});
}
const isSaby = l=>l.direction==='СБИС лицензии (Saby)';

const RULES = [
  {id:'r_autoreply', ico:'', t:'Мгновенный ответ ИИ во всех каналах', d:'Сообщение из MAX, Telegram, WhatsApp или заявка с сайта создаёт лида или находит его по контакту. ИИ отвечает за секунды, круглосуточно, в том же канале.', f:'Входящее → лид → ответ ИИ'},
  {id:'r_qualify', ico:'', t:'Автоквалификация и скоринг', d:'ИИ определяет направление (кассы, Эвотор, СБИС лицензии, Digital, техподдержка) и заполняет карточку: тип бизнеса, число точек/касс, текущее ПО, требования (ЕГАИС, маркировка, 1С, iiko, эквайринг), город, сроки, бюджет. Ставит скоринг 0–100.', f:'Диалог → направление и поля → скоринг'},
  {id:'r_route', ico:'', t:'Маршрутизация по направлениям', d:'Кассы и Эвотор распределяются между менеджерами по продажам: кому меньше всего открытых сделок и задач. CRM, боты и ИИ уходят менеджеру Digital, сервисные обращения — в техподдержку. Выезды делят между инженерами по загрузке.', f:'Направление → свободный сотрудник'},
  {id:'r_support', ico:'', t:'Техподдержка 24/7: первая линия ИИ', d:'Если клиент пишет о неисправности («касса не пробивает», «ошибка ОФД», «закончился ФН»), ИИ сразу даёт первичную диагностику и заводит тикет на техподдержку (30 минут). Руководитель техотдела получает задачу проконтролировать, что тикет решён в течение 2 часов.', f:'Неисправность → подсказки ИИ → тикет инженеру'},
  {id:'r_meeting', ico:'', t:'Автозапись на демо, аудит или выезд', d:'Когда клиент согласовал время, ИИ переводит сделку в «Подбор решения / демо». Варианты: демонстрация касс в офисе на Толстого, 32а, выезд инженера или созвон-аудит для Digital. Ставит задачу исполнителю.', f:'Согласие на время → стадия → задача'},
  {id:'r_handoff', ico:'', t:'Передача менеджеру по триггерам', d:'Если клиент просит человека, недоволен, речь о госзакупке (44-ФЗ/223-ФЗ) или бюджет выше порога, ИИ выключает автопилот и ставит срочную задачу ответственному за эскалации (по умолчанию — гендиректор, меняется на вкладке «Команда»).', f:'Триггер → автопилот выкл. → задача руководителю'},
  {id:'r_missed', ico:'', t:'Пропущенный звонок → перезвон', d:'Если клиент есть в мессенджере, ИИ пишет ему туда. Менеджеру ставится задача перезвонить за 15 минут.', f:'Пропущенный → сообщение → задача 15 мин'},
  {id:'r_callsum', ico:'', t:'Расшифровка и резюме звонков', d:'Запись звонка расшифровывается. ИИ делает резюме, обновляет карточку и предлагает следующий шаг.', f:'Звонок → расшифровка → резюме → поля'},
  {id:'r_estimate', ico:'', t:'Подбор комплекта и смета от ИИ', d:'Для касс ИИ собирает комплект: касса, ФН, ОФД, сканер, ПО, регистрация, ЕГАИС и маркировка. Для Digital — состав работ по внедрению. Цены берёт только из прайса, неизвестные оставляет менеджеру.', f:'Стадия → комплект и смета → проверка'},
  {id:'r_proposal', ico:'', t:'Отправка КП и дожим', d:'ИИ отправляет КП с сопроводительным сообщением. Если ответа нет 3 дня — пишет напоминание.', f:'КП → 3 дня тишины → напоминание'},
  {id:'r_invoice', ico:'', t:'Счёт → контроль оплаты', d:'Ставит задачу выставить счёт в СБИС. Если за 2 дня нет оплаты — ИИ мягко напоминает клиенту.', f:'Счёт → 2 дня без оплаты → напоминание'},
  {id:'r_deploy', ico:'', t:'Оплата → внедрение', d:'Кассы: резерв оборудования, регистрация ККТ в ФНС, подключение ОФД, ЕГАИС и маркировка, выезд инженера, обучение кассиров. Digital: стартовый созвон, ТЗ, внедрение примерно за 4 недели.', f:'Оплачено → чек-лист задач по направлению'},
  {id:'r_won', ico:'', t:'Запуск → отзыв и сервис', d:'ИИ просит отзыв, ставит задачу предложить абонентскую техподдержку и запоминает сроки ОФД и ФН клиента.', f:'Запуск → отзыв → сроки ФН/ОФД'},
  {id:'r_renewal', ico:'', t:'Продление ОФД, ФН и лицензий СБИС', d:'За 30 дней до окончания ключа ОФД, срока ФН или лицензий СБИС (Saby) ИИ пишет клиенту и предлагает продление или замену. Менеджеру ставится задача выставить счёт. Это повторные продажи без участия человека.', f:'−30 дней до окончания → сообщение → счёт'},
  {id:'r_reactivate', ico:'', t:'Реактивация зависших лидов', d:'7 дней без движения в «Новом обращении» или «Квалификации» — ИИ пишет клиенту.', f:'7 дней тишины → сообщение ИИ'},
  {id:'r_lost', ico:'', t:'Отказ → причина и повтор через 90 дней', d:'ИИ уточняет причину отказа. Через 90 дней ставится задача повторного контакта.', f:'Отказ → причина → задача через 90 дней'},
];

const DEFAULT_SETTINGS = {
  companyName:'WorldCashbox (ООО «Ворлдкэшбокс»)',
  profile:'Владивосток, ул. Толстого, 32а, офис 308. Более 10 лет на рынке. Продажа и настройка кассового оборудования, POS-систем и ПО для розницы, общепита, аптек и сферы услуг. Официальный партнёр Эвотор (направление EVOBOX). Направление Digital: CRM, сайты, чат-боты, ИИ-ассистенты, интеграции. Поставки и поддержка по Приморскому краю и Дальнему Востоку, все задачи «в одном окне». Тел. +7 (423) 2-799-759, vl@worldcashbox.ru, пн–пт 9:00–18:00 (Владивосток).',
  services:'Онлайн-кассы и смарт-терминалы Эвотор (официальный партнёр), АТОЛ, POSCenter — подбор под бизнес. Цены и акции производителя (например, «касса за 100 ₽») уточняет менеджер\nФискальные регистраторы, POS-терминалы, сканеры, принтеры чеков и этикеток, ТСД (DataMobile — официальный партнёр, Mindeo), весы, денежные ящики — цена по прайсу\nРегистрация ККТ в ФНС и подключение ОФД (ключ ОФД — 450 ₽/мес)\nМаркировка «Честный знак», ЕГАИС, установка модуля ТС ПИоТ\nТовароучёт: 1С:Розница 8 базовая — 3 685 ₽; iiko для общепита; интеграция касс с учётными системами и сервисами\nТехническая поддержка 24/7, сервис оборудования\nСБИС (Saby) лицензии — официальные права использования: ЭДО (Saby Docs), электронная отчётность, EDI, Saby OFD, Saby Retail / Presto (кассовое ПО), Saby Report, TMS / ЭПД, Saby CRM и Desk (контакт-центр); подключение, продление, электронная подпись (КЭП), настройка кабинета и обучение — цены по прайсу и каталогу\nDigital: внедрение Битрикс24 (партнёр 1С-Битрикс, статус «Бизнес»), amoCRM, RetailCRM, Мегаплан; сайты и лендинги; чат-боты; ИИ-ассистенты; интеграции с 1С, телефонией, маркетплейсами. Первая консультация бесплатно, стоимость фиксируется в ТЗ, типовое внедрение CRM — около 4 недель\nРасходники: чековая лента 80×70 — 154 ₽, термоэтикетки 94×80 — 278 ₽',
  /* Команда подтягивается из раздела «Люди» офиса (snapshot / team-roster). */
  team:[],
  teamHidden:[],
  escalation:'',
  handoffBudget:500000,
  tone:'Вежливо, по делу, на «Вы», коротко. Как опытный специалист по кассам и автоматизации, без канцелярита',
  autopilot:true,
  rules:Object.fromEntries(RULES.map(r=>[r.id,true])),
  clockOffset:0,
  /* Дней на этап: при входе ставится автозадача со сроком. 0 — без автосрока. */
  stageSla:{new:1,qual:1,solution:2,proposal:3,invoice:2,deploy:7,won:0,ticket:0.5,lost:0},
};

/* ============================ STATE ============================ */
const S = {
  leads:[], settings:JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
  db:null, sample:null, aiState:'pending',
  openId:null, inboxId:null, inboxFilter:'all', busy:{}, view:'pipeline',
  role:'manager', mtab:'chat', talk:'chat', sideTab:'work',
  cardPane:(()=>{ try{ return localStorage.getItem('crm_card_pane')==='1'; }catch(e){ return false; } })(),
  selected:{},
  loadTimer:null, firstData:false, readOnly:false, platform:false, bbProviders:[], agentsAutoreply:false, agentsMessengerWrite:false,
};
const NAV = [
  {id:'pipeline', n:'Воронка', i:''},
  {id:'inbox', n:'Мессенджеры', i:''},
  {id:'calls', n:'Телефония', i:''},
  {id:'clients', n:'Клиенты (Saby)', i:''},
  {id:'catalog', n:'Каталог', i:''},
  {id:'tasks', n:'Задачи', i:''},
  {id:'renewals', n:'Продления ФН/ОФД/СБИС', i:''},
  {id:'team', n:'Команда', i:''},
  {id:'automation', n:'Автоматизации', i:''},
  {id:'dashboard', n:'Аналитика', i:''},
  {id:'settings', n:'Настройки', i:''},
];
function ownBase(){ return !!(PLATFORM_AUTH && PLATFORM_AUTH.org_slug==='wcb'); }
function navItems(){ return NAV.filter(n=>ownBase() || (n.id!=='clients' && n.id!=='catalog')); }
function allowedView(id){ return navItems().some(n=>n.id===id) ? id : 'pipeline'; }
/* ============================ UTILS ============================ */
function crmRoot(){ return document.getElementById("desk-crm-root"); }
const $ = s => crmRoot().querySelector(s);
function byId(id){ return crmRoot().querySelector("#"+id); }
function deskFetch(input, init){
  const next = Object.assign({}, init || {});
  next.credentials = "include";
  if(next.headers){
    const headers = new Headers(next.headers);
    headers.delete("Authorization");
    headers.delete("X-Org-Id");
    next.headers = headers;
  }
  return window.fetch(input, next);
}

const esc = s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const DAY = 86400000;
const now = ()=>Date.now() + (Number(S.settings.clockOffset)||0)*DAY;
const uid = p=>(p||'x')+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const rule = id=>S.settings.rules ? S.settings.rules[id]!==false : true;
const fmtT = t=>{const d=new Date(t);return d.toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit'})+' '+d.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});};
const fmtD = t=>new Date(t).toLocaleDateString('ru-RU',{day:'numeric',month:'short'});
const fmtDY = t=>new Date(t).toLocaleDateString('ru-RU',{day:'numeric',month:'short',year:'numeric'});
const money = n=>{n=Number(n)||0; if(!n) return '—'; if(n>=1e6) return (n/1e6).toFixed(n%1e6?1:0).replace('.',',')+' млн ₽'; if(n>=1e4) return Math.round(n/1000)+' тыс ₽'; return n.toLocaleString('ru-RU')+' ₽';};
const clone = o=>JSON.parse(JSON.stringify(o));
function toast(t,ms){const el=$('#toast');el.textContent=t;el.classList.add('on');clearTimeout(toast._t);toast._t=setTimeout(()=>el.classList.remove('on'),ms||2800);}
function parseBudget(v){
  if(typeof v==='number') return v;
  const s=String(v||'').toLowerCase().replace(/\s/g,'').replace(',', '.');
  const m=s.match(/(\d+(?:\.\d+)?)(млн|m|тыс|к|k)?/);
  if(!m) return 0;
  let n=parseFloat(m[1]); const u=m[2]||'';
  if(u==='млн'||u==='m') n*=1e6; else if(u==='тыс'||u==='к'||u==='k') n*=1e3;
  return Math.round(n);
}
function lastMsg(l){const m=(l.messages||[]).filter(x=>x.from!=='system');return m[m.length-1];}
function fileKind(f){ const k=String(f&&f.kind||'').toLowerCase(); const mime=String(f&&f.mime||'').toLowerCase(); if(k==='photo'||k==='image'||mime.startsWith('image/')) return 'photo'; if(k==='voice'||k==='audio'||mime.startsWith('audio/')) return 'audio'; return 'file'; }
function previewText(m){ if(!m) return ''; if(m.kind==='call') return m.summary||'Звонок'; const f=(m.files||[])[0]; if(f){ const kind=fileKind(f); return kind==='photo'?'Фото':kind==='audio'?'Голосовое':'Файл'; } return m.text||''; }
function mediaSrc(f){ return '/api/v1/desk/channels/baobab/media?v=4&u='+encodeURIComponent(f.url||''); }
const mediaBlobCache = Object.create(null);
async function mediaBlob(src){
  if(mediaBlobCache[src]) return mediaBlobCache[src];
  const res = await deskFetch(src);
  if(!res.ok) throw new Error('media '+res.status);
  const blob = await res.blob();
  if(!blob || !blob.size) throw new Error('empty');
  const url = URL.createObjectURL(blob);
  mediaBlobCache[src] = url;
  return url;
}
function mediaHtml(m){
  return (m.files||[]).map(f=>{
    const src=mediaSrc(f);
    const kind=fileKind(f);
    if(kind==='photo') return `<button type="button" class="shotbtn" data-photo="${esc(src)}" title="Открыть фото"><img class="shot" data-media="${esc(src)}" alt="Фото"></button>`;
    if(kind==='audio') return `<audio class="voice" controls preload="none" data-media="${esc(src)}"></audio>`;
    return `<a class="doc" href="#" data-media-link="${esc(src)}">Файл</a>`;
  }).join('');
}
async function hydrateMedia(root){
  if(!root) return;
  const nodes = root.querySelectorAll('[data-media]');
  for(const el of nodes){
    const src = el.getAttribute('data-media');
    if(!src || el.dataset.ready==='1') continue;
    try{
      const url = await mediaBlob(src);
      el.src = url;
      el.dataset.ready = '1';
    }catch(err){
      el.dataset.ready = '0';
      if(el.tagName==='IMG'){
        el.alt = 'Фото не открылось';
        el.classList.add('shot-bad');
      }
    }
  }
  root.querySelectorAll('[data-media-link]').forEach(a=>{
    if(a.dataset.bound==='1') return;
    a.dataset.bound='1';
    a.addEventListener('click', async e=>{
      e.preventDefault();
      try{
        const url = await mediaBlob(a.getAttribute('data-media-link'));
        window.open(url);
      }catch(err){ toast('Файл не открылся'); }
    });
  });
}
async function openPhoto(src){
  const root = crmRoot() || document.body;
  let box = root.querySelector('#photoView');
  if(!box){
    box = document.createElement('div');
    box.id = 'photoView';
    box.className = 'photoview';
    box.innerHTML = '<button type="button" class="photox" aria-label="Закрыть">×</button><img alt="Фото">';
    root.appendChild(box);
    box.addEventListener('click', e=>{ if(e.target.closest('img')) return; closePhoto(); });
  }
  const img = box.querySelector('img');
  img.removeAttribute('src');
  box.classList.add('on');
  try{
    img.src = await mediaBlob(src);
  }catch(err){
    closePhoto();
    toast('Фото не открылось');
  }
}
function closePhoto(){
  const box = (crmRoot()||document).querySelector('#photoView');
  if(!box) return;
  box.classList.remove('on');
  const img = box.querySelector('img');
  if(img) img.removeAttribute('src');
}
function lastClientTs(l){const m=(l.messages||[]).filter(x=>x.from==='client');return m.length?m[m.length-1].ts:l.createdAt;}

/* ============================ STORAGE ============================ */
const writeChain = {}, pending = {};
function saveLeadData(lead){
  lead.updatedAt = now();
  if(lead.log && lead.log.length>120) lead.log = lead.log.slice(-120);
  const i = S.leads.findIndex(x=>x.id===lead.id);
  if(i<0) S.leads.push(lead); else S.leads[i]=lead;
  if(!S.db || S.readOnly) return;
  pending[lead.id] = clone(lead);
  writeChain[lead.id] = (writeChain[lead.id]||Promise.resolve(true)).then(async(prevOk)=>{
    const body = pending[lead.id];
    if(!body) return prevOk !== false;
    delete pending[lead.id];
    const data = {...body}; delete data.id;
    // Save сделки никогда не шлёт в MAX (см. POST .../send-outbound).
    delete data._outbound; delete data.outbound;
    try{ await S.db.collection('leads').doc(lead.id).set(data); return true; }
    catch(e){ handleWriteErr(e); return false; }
  });
}
function afterLeadSaved(leadId){
  if(!S.db || S.readOnly || !leadId) return Promise.resolve(false);
  return writeChain[leadId] || Promise.resolve(false);
}
function saveLead(lead, opts){
  saveLeadData(lead);
  if(opts && opts.full) scheduleRender({full:true});
  else scheduleRender({soft:true});
}
let _renderTimer=null, _renderOpts=null;
function scheduleRender(opts){
  const o=opts||{};
  if(o.full || o.force){
    if(_renderTimer){ clearTimeout(_renderTimer); _renderTimer=null; }
    _renderOpts=null;
    render({soft:false, force:!!o.force});
    return;
  }
  _renderOpts = Object.assign({}, _renderOpts||{}, o, {soft:true});
  if(_renderTimer) return;
  _renderTimer = setTimeout(()=>{
    _renderTimer=null;
    const next=_renderOpts; _renderOpts=null;
    render(next||{soft:true});
  }, 80);
}
const outboundOnce = {};
const sendLock = {};
async function sendLeadOutbound(leadId, messageId){
  const auth = platformAuth();
  if(!auth || !auth.org_id || !leadId || !messageId || outboundOnce[messageId]) return;
  outboundOnce[messageId] = 'busy';
  try{
    const r = await deskFetch('/api/v1/desk/crm/leads/'+encodeURIComponent(leadId)+'/send-outbound?message_id='+encodeURIComponent(messageId), {
      method:'POST', headers:platformHeaders(auth),
    });
    const data = await r.json().catch(()=>({}));
    if(!r.ok){
      delete outboundOnce[messageId];
      toast(typeof data.detail==='string' && data.detail ? data.detail : 'Не удалось отправить в мессенджер');
      return;
    }
    outboundOnce[messageId] = 'sent';
    const lead = S.leads.find(x=>x.id===leadId);
    if(!lead) return;
    const sent = (lead.messages||[]).find(m=>m && m.id===messageId);
    if(sent){ sent.deliver=false; sent.sent=true; }
    if(data.handle && String(data.handle).startsWith('bb:')){
      const via=outboundVia(lead);
      lead.handle=data.handle;
      lead.handleVia=via;
      lead.replyVia=via;
      lead.replyHandles=Object.assign({}, lead.replyHandles||{}, {[via]:data.handle});
      toast('Сообщение ушло в '+((CH[via]||{}).n||'мессенджер'));
    }
    saveLeadData(lead);
  }catch(e){
    delete outboundOnce[messageId];
    toast('Не удалось отправить в мессенджер');
  }
}
let settingsChain = Promise.resolve(), settingsPending=null;
function saveSettings(){
  render();
  if(!S.db || S.readOnly) return;
  settingsPending = clone(S.settings);
  settingsChain = settingsChain.then(async()=>{
    const b=settingsPending; if(!b) return; settingsPending=null;
    try{ await S.db.doc('settings/main').set(b);}catch(e){handleWriteErr(e);}
  });
}
function handleWriteErr(e){
  const c=e&&e.code;
  if(c==='invalid_argument'){ S.readOnly=true; toast('Нет прав на запись — CRM открыта только для просмотра'); }
  else if(c==='quota_exceeded'){ toast('Хранилище заполнено: удалите старые лиды'); }
  else toast('Не удалось сохранить: '+(e&&e.message||c||'ошибка'));
  render();
}
function selectedDealIds(){
  const map=S.selected||{};
  return Object.keys(map).filter(id=>map[id] && S.leads.some(l=>l.id===id));
}
function setDealSelected(id, on){
  if(!S.selected) S.selected={};
  if(on) S.selected[id]=true;
  else delete S.selected[id];
}
function clearDealSelection(){ S.selected={}; }
async function deleteLeads(ids){
  const list=[...new Set((ids||[]).filter(Boolean))];
  if(!list.length) return;
  const kill=new Set(list);
  S.leads=S.leads.filter(l=>!kill.has(l.id));
  list.forEach(id=>{ if(S.selected) delete S.selected[id]; });
  if(S.openId && kill.has(S.openId)) closeDrawer();
  render();
  if(S.db && !S.readOnly){
    for(const id of list){
      try{ await S.db.collection('leads').doc(id).delete(); }
      catch(e){ handleWriteErr(e); }
    }
  }
  toast(list.length===1 ? 'Сделка удалена' : ('Удалено сделок: '+list.length));
}
async function deleteLead(id){ return deleteLeads([id]); }
function confirmDeleteDeals(ids){
  const list=[...new Set((ids||[]).filter(Boolean))];
  if(!list.length){ toast('Сначала отметьте сделки'); return; }
  const text=list.length===1
    ? 'Удалить эту сделку и всю переписку?'
    : ('Удалить выбранные сделки ('+list.length+') и переписку?');
  confirmModal(text, ()=>{ void deleteLeads(list); });
}

/* ============================ LEAD HELPERS ============================ */
const FIELD_KEYS = ['name','company','inn','phone','direction','businessType','points','task','currentSystem','requirements','city','deadline','budget','decisionMaker'];
const FIELD_N = {name:'Имя',company:'Компания / ИП',inn:'ИНН',phone:'Телефон',direction:'Направление',businessType:'Тип бизнеса',points:'Точек / касс / пользователей',task:'Задача',currentSystem:'Сейчас стоит (касса, ПО)',requirements:'Требования (ЕГАИС, маркировка, 1С…)',city:'Город / адрес',deadline:'Сроки',budget:'Бюджет',decisionMaker:'Кто принимает решение'};
function newLead(channel, contact){
  const l = {id:uid('L'), channel, engineer:'', clientIdx:-1, stage:'new', createdAt:now(), updatedAt:now(),
    score:0, aiSummary:'', nextAction:'', autopilot:true, handoff:false, unread:true, owner:'',
    messages:[], calls:[], tasks:[], log:[], docs:null, lostReason:'', flags:{}, draft:'', handle:contact.handle||''};
  FIELD_KEYS.forEach(k=>l[k]= k==='budget'?0:'');
  l.name=contact.name||''; l.company=contact.company||''; l.phone=contact.phone||'';
  return l;
}
function addMsg(l, from, text, extra){ l.messages = l.messages||[]; const msg={id:uid('m'),from,text,ts:now(),...(extra||{})}; l.messages.push(msg); return msg; }
function addLog(l, text, who){ l.log=l.log||[]; l.log.push({ts:now(), text, who:who||'auto'}); }
function addTask(l, title, dueInMin, who, auto){ l.tasks=l.tasks||[]; l.tasks.push({id:uid('t'),title,due:now()+dueInMin*60000,who:who||'Менеджер',done:false,auto:auto!==false,createdAt:now()}); }
const ENG_STATUS={pool:'Пул', active:'В работе', waiting:'Ожидание', done:'Готово'};
const ENG_JOB_LIVE={};
let TASKS_ACCESS=null;
function engJobsListHref(){
  const full=TASKS_ACCESS && (TASKS_ACCESS.canSwitch || TASKS_ACCESS.current==='engineering');
  return full ? '/tasks?department=engineering' : '/tasks?view=engjobs';
}
function engJobHref(id){
  const full=TASKS_ACCESS && (TASKS_ACCESS.canSwitch || TASKS_ACCESS.current==='engineering');
  if(full) return '/tasks?department=engineering&job='+encodeURIComponent(id);
  return '/tasks?view=engjobs&job='+encodeURIComponent(id);
}
async function loadTasksAccess(){
  if(TASKS_ACCESS) return TASKS_ACCESS;
  try{
    const r=await deskFetch('/api/tasks/boards/departments');
    if(r.ok) TASKS_ACCESS=await r.json();
  }catch(e){ TASKS_ACCESS=TASKS_ACCESS||null; }
  return TASKS_ACCESS;
}
async function refreshEngJobLive(l){
  const jobs=engJobsOf(l);
  if(!jobs.length || !l) return;
  await loadTasksAccess();
  let changed=false;
  await Promise.all(jobs.map(async j=>{
    try{
      const r=await deskFetch('/api/v1/engineering/jobs/'+encodeURIComponent(j.id));
      if(!r.ok) return;
      const data=await r.json();
      const next={status:data.status||'', assignee:data.assigneeName||''};
      const prev=ENG_JOB_LIVE[j.id];
      if(!prev || prev.status!==next.status || prev.assignee!==next.assignee){ ENG_JOB_LIVE[j.id]=next; changed=true; }
    }catch(e){}
  }));
  if(changed && S.openId===l.id) mountWorkspace(l.id, null);
}
function engJobsOf(l){
  const rows=(Array.isArray(l.engJobs)?l.engJobs:[]).filter(j=>j&&j.id).map(j=>({id:String(j.id),title:String(j.title||'')}));
  if(l.engJobId && !rows.some(j=>j.id===l.engJobId)) rows.push({id:String(l.engJobId), title:String(l.engTitle||'')});
  return rows;
}
function completeness(l){ const k=['name','businessType','task','points','city','requirements','phone']; return k.filter(x=>l[x]&&String(l[x]).trim()).length/k.length; }
function findLeadByContact(channel, handle, phone){
  return S.leads.find(l=>(handle && l.handle===handle && l.channel===channel) || (phone && l.phone && l.phone.replace(/\D/g,'').slice(-10)===String(phone).replace(/\D/g,'').slice(-10)));
}
const ROUTING = {sales:'Продажи: кассы и Эвотор',saby:'Лицензии СБИС (Saby)',digital:'Менеджер Digital',dev:'Внедрение Digital (программист)',engineer:'Инженер (выезды, ККТ, ЕГАИС, маркировка)',support:'Техподдержка (тикеты)',techlead:'Руководитель тех. отдела (эскалация тикетов)',accounting:'Бухгалтерия (счета, УПД)',head:'Руководство',none:'Не распределять'};
const team = ()=>(S.settings.team||[]);
const shortName = n=>{const p=String(n||'').split(' '); return p.length>=2 && p[1] ? p[0]+' '+p[1][0]+'.'+(p[2]?p[2][0]+'.':'') : n;};
function members(routing){ return team().filter(m=>m.active!==false && m.routing===routing).map(m=>m.name); }
function openLoad(name){ return S.leads.reduce((s,l)=>s+(l.owner===name&&!['won','lost'].includes(l.stage)?1:0)+(l.tasks||[]).filter(t=>!t.done&&t.who===name).length,0); }
function leastLoaded(routing, fb){ const arr=members(routing); if(!arr.length) return fb||'Не назначен'; return arr.slice().sort((a,b)=>openLoad(a)-openLoad(b))[0]; }
const rop = ()=>S.settings.escalation || members('head')[0] || 'Руководитель';
const accountant = ()=>members('accounting')[0] || 'Бухгалтерия';
function pickMgr(l){ return isSaby(l) ? leastLoaded('saby', leastLoaded('sales')) : isDigital(l) ? leastLoaded('digital') : l.direction==='Сервис и техподдержка' ? (members('support')[0]||leastLoaded('engineer')) : leastLoaded('sales'); }
function pickEng(l){
  if(isDigital(l)) return leastLoaded('dev', leastLoaded('digital'));
  if(isSaby(l)) return leastLoaded('saby', leastLoaded('sales'));
  if(l.direction==='Сервис и техподдержка') return members('support')[0] || leastLoaded('engineer');
  return (l.engineer && members('engineer').includes(l.engineer)) ? l.engineer : leastLoaded('engineer'); }
function teamForPrompt(){ return Object.keys(ROUTING).filter(k=>k!=='none').map(k=>{const m=members(k); return m.length? ROUTING[k]+': '+m.map(shortName).join(', ') : '';}).filter(Boolean).join('\n'); }
function parseInnKpp(raw){
  const digits=String(raw||'').replace(/\D/g,'');
  if(digits.length===10 || digits.length===12) return {inn:digits, kpp:''};
  if(digits.length===19) return {inn:digits.slice(0,10), kpp:digits.slice(10)};
  if(digits.length===21) return {inn:digits.slice(0,12), kpp:digits.slice(12)};
  return {inn:'', kpp:''};
}
function innDigits(raw){ return parseInnKpp(raw).inn; }
function authManagerName(){
  const auth=platformAuth()||{};
  const me=String(auth.full_name||'').trim();
  const row=team().find(m=>m.active!==false && (personMatch(m.name, me) || (auth.user_id && m.id===auth.user_id)));
  return row ? String(row.name||'') : '';
}
function managerWho(){ return authManagerName() || String((platformAuth()||{}).full_name||'').trim() || 'Менеджер'; }
function managerSelectHtml(selected, id){
  const names=team().filter(m=>m.active!==false && m.routing!=='none').map(m=>m.name).sort((a,b)=>a.localeCompare(b,'ru'));
  if(selected && !names.includes(selected)) names.unshift(selected);
  return `<select ${id?`id="${id}"`:''} data-owner-sel="1">${`<option value="">— не назначен —</option>`}${names.map(n=>`<option value="${esc(n)}" ${n===selected?'selected':''}>${esc(n)}</option>`).join('')}</select>`;
}
function applyInnKpp(target, raw){
  const parsed=parseInnKpp(raw);
  if(!target) return parsed;
  if(parsed.inn){
    target.inn=parsed.inn;
    if(parsed.kpp) target.kpp=parsed.kpp;
  } else if(String(raw||'').trim()) target.inn=String(raw).trim();
  return parsed;
}

/* ============================ AI AGENT ============================ */
const leadFacts = l=>Object.fromEntries(FIELD_KEYS.map(k=>[k,l[k]||'']));
function convo(l, n){
  return (l.messages||[]).slice(-(n||24)).map(m=>{
    const who = m.from==='client'?'Клиент':m.from==='ai'?'ИИ-менеджер':m.from==='manager'?'Менеджер':'Система';
    return who+': '+(m.kind==='call' ? '[звонок] '+(m.summary||m.text) : m.text);
  }).join('\n');
}
function agentPrompt(l, trigger){
  const st=S.settings;
  return `Ты — менеджер компании ${st.companyName}.
О компании: ${st.profile}
Услуги, товары и известные цены:
${st.services}
Команда (называй клиенту только имя ответственного, если уместно):
${teamForPrompt()}
Тон: ${st.tone}

Направления (поле direction): "Кассы и оборудование", "Эвотор", "СБИС лицензии (Saby)", "Digital: CRM, боты, ИИ", "Сервис и техподдержка".
Говори с клиентом по инструкции сотрудника, которая придёт вместе с запросом. Ответь на последнее сообщение своими словами. Канал: ${CH[l.channel].n}.
В переписке изучай реплики «Менеджер:» — так живые сотрудники писали клиентам; держи тот же тон и длину.
Товары и услуги предлагай ТОЛЬКО из каталога сайта worldcashbox.ru и из каталога CRM в конце запроса — названия копируй буквально, не выдумывай модели.
Обучение по диалогам менеджеров — для стиля, тона и того, что обычно предлагают в похожей ситуации; чужие названия товаров из чатов не подставляй, если их нет в каталоге.
Клиенту нельзя понять, что отвечает программа: никаких слов «ИИ», «бот», «нейросеть», «ассистент».
${!S.agentsMessengerWrite ? 'Сейчас писать клиенту в мессенджер нельзя: reply — черновик для менеджера, сам клиенту не уйдёт.\n' : ''}Цену для позиции из каталога бери из каталога/сайта; из диалогов менеджеров — только как доп. формулировку. Нет суммы — не называй.
Если сам решил оформить документ, начни reply со слова «Счёт» или «Коммерческое предложение» и заполни items. PDF собирает система, таблицу в reply не расписывай.
Поле stage — id по смыслу переписки: new, qual, solution, proposal, invoice, deploy, won, ticket, lost.
Если клиент согласился на встречу — meetingAgreed=true, meetingDate и meetingType ("демо в офисе" | "выезд инженера" | "созвон-аудит").
- handoff=true только если клиент просит человека, недоволен или речь о госзакупке (44-ФЗ/223-ФЗ). Тогда скажи, что подключаешь коллегу из офиса.
- notTarget=true для спама и вакансий.

Стадия: ${STAGE[l.stage].name}
Известно о клиенте (JSON): ${JSON.stringify(leadFacts(l))}
${(l.aiCorrections||[]).length?'Правки менеджера по этой сделке — это верный вариант:\n'+(l.aiCorrections||[]).slice(-6).map(x=>(x.kind||'правка')+': '+(x.original?'было «'+x.original+'» → ':'')+'стало «'+x.corrected+'»').join('\n')+'\n':''}${l.aiSummaryLocked&&l.aiSummary?'Разбор, который утвердил менеджер: '+l.aiSummary+'\n':''}${l.nextActionState==='custom'&&l.nextAction?'Следующий шаг менеджера: '+l.nextAction+'\n':''}Событие: ${trigger}
Переписка:
${convo(l)}

Верни ТОЛЬКО JSON:
{"reply":"","intent":"sales","fields":{"name":"","company":"","inn":"","phone":"","direction":"","businessType":"","points":"","task":"","currentSystem":"","requirements":"","city":"","deadline":"","budget":0,"decisionMaker":""},
 "score":0,"summary":"2-3 предложения о клиенте и этапе","nextAction":"",
 "meetingAgreed":false,"meetingDate":"","meetingType":"",
 "items":[{"name":"","unit":"шт","qty":1,"price":0}],
 "stage":"qual",
 "handoff":false,"handoffReason":"","notTarget":false}
stage — один из id: new, qual, solution, proposal, invoice, deploy, won, ticket, lost.
В fields — только то, что точно известно (budget — число в рублях или 0).`;
}
function crmCatalogBlock(prompt, leadId){
  if(!Array.isArray(LOCALDATA.catalog) || !LOCALDATA.catalog.length) return '';
  const lead = leadId ? S.leads.find(x=>x.id===leadId) : null;
  const q = [
    prompt,
    lead && lead.task,
    lead && lead.requirements,
    lead && lead.direction,
    lead && lead.businessType,
    lead && (lead.messages||[]).slice(-4).map(m=>m.text||'').join(' '),
  ].filter(Boolean).join(' ');
  const rows = catalogSearch(q, 20);
  if(!rows.length) return '';
  return '\n\nКаталог CRM (номенклатура). Предлагай только эти позиции, названия копируй буквально:\n'
    + rows.map(({c})=>`- ${c.name}${c.price?` — ${Number(c.price).toLocaleString('ru-RU')} ₽`:''}${c.sku?` · ${c.sku}`:''}`).join('\n');
}
async function askAI(prompt, leadId){
  if(!S.sample) throw {code:'no_ai'};
  try{
    const full = prompt + crmCatalogBlock(prompt, leadId);
    const v = await S.sample.json(full,{modelTier:'default', leadId:leadId||''});
    S.aiState='on';
    return v;
  }
  catch(e){
    if(e && e.code==='not_granted'){ S.sample=null; S.aiState='off'; renderSide(); }
    if(e && e.code==='rate_limited'){ toast('ИИ: слишком много запросов, пауза'); }
    throw e;
  }
}

/* -------- rule-based fallback when Claude is unavailable -------- */
const KW_BIZ = [['продукт','Продуктовый магазин'],['пив','Магазин (пиво/алкоголь)'],['алкогол','Магазин (пиво/алкоголь)'],['аптек','Аптека'],['кофейн','Кофейня'],['кафе','Кафе'],['ресторан','Ресторан'],['бар','Бар'],['столов','Столовая'],['пекарн','Пекарня'],['одежд','Магазин одежды'],['обув','Магазин обуви'],['строй','Магазин стройматериалов'],['салон','Салон красоты'],['автосервис','Автосервис'],['маркетплейс','Продавец маркетплейсов'],['отдел продаж','B2B / отдел продаж'],['логист','Логистика'],['магазин','Магазин'],['школ','Госучреждение']];
const KW_REQ = [['эдо','ЭДО (Saby Docs)'],['отчетност','Отчётность'],['отчётност','Отчётность'],['edi','EDI'],['кэп','КЭП'],['подпис','КЭП'],['presto','Saby Presto'],['tms','Saby TMS'],['егаис','ЕГАИС'],['пив','ЕГАИС'],['алкогол','ЕГАИС'],['маркиров','Маркировка «Честный знак»'],['честный знак','Маркировка «Честный знак»'],['лекарств','Маркировка «Честный знак»'],['1с','1С'],['iiko','iiko'],['айко','iiko'],['эквайр','Эквайринг'],['тсд','ТСД'],['сканер','Сканер'],['весы','Весы'],['этикет','Принтер этикеток'],['кухонн','Кухонный принтер'],['битрикс','Битрикс24'],['amo','amoCRM'],['амо','amoCRM'],['телефон','Телефония'],['бот','Чат-бот'],['сайт','Сайт'],['ии','ИИ-ассистент'],['маркетплейс','Интеграция с маркетплейсами']];
const RE_SUPPORT = /(не печата|не пробива|не работа|ошибк|слома|завис|не уход|не отправля|не включа|не видит|закончил(ся|ась)? ?(фн|накопител)|истек|истёк|помогите срочно|техподдерж)/;
function heuristic(l){
  const txt = (l.messages||[]).filter(m=>m.from==='client').map(m=>m.text).join(' \n ');
  const low = txt.toLowerCase(); const f={};
  const nm = txt.match(/меня зовут\s+([А-ЯЁA-Z][а-яёa-z]+)/i) || txt.match(/(?:^|\n)\s*(?:это\s+)?([А-ЯЁ][а-яё]+)[,.]?\s+(?:из|ИП|здравствуйте)/) || txt.match(/\bя\s+([А-ЯЁ][а-яё]+)[,.]/);
  if(nm) f.name=nm[1];
  const co = txt.match(/(ООО|АО|ИП|ПАО)\s*[«"]?([^»",.\n]+)/); if(co) f.company=co[1]+' «'+co[2].trim()+'»';
  const inn = txt.match(/ИНН\s*:?\s*(\d{10}|\d{12})/i); if(inn) f.inn=inn[1];
  const ph = txt.match(/(\+7|8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}/); if(ph) f.phone=ph[0];
  for(const [k,v] of KW_BIZ) if(low.includes(k)){f.businessType=v;break;}
  const req=[...new Set(KW_REQ.filter(([k])=>new RegExp('(^|[^а-яё])'+k).test(low)).map(x=>x[1]))]; if(req.length) f.requirements=req.join(', ');
  const pt = txt.match(/(\d+|одн\S*|один|две|два|три|четыре|пять)\s?(точ\S*|касс\S*|магазин\S*|терминал\S*|человек|менеджер\S*|пользовател\S*|юрлиц\S*|ККТ)/i); if(pt) f.points=pt[0];
  const bd = low.match(/(\d+[.,]?\d*)\s?(млн|тыс|к\b)/); if(bd) f.budget=parseBudget(bd[0]);
  const ct = txt.match(/(Владивосток\S*|Уссурийск\S*|Находк\S*|Арт[её]м\S*|Хабаровск\S*|Больш\S+ Камн\S*|Спасск\S*|Партизанск\S*|Арсеньев\S*|Благовещенск\S*|Южно-Сахалинск\S*|Втор\S+ Речк\S*|Светланск\S*|Эгершельд\S*|Чуркин\S*|Седанк\S*|Патрокл\S*|[Уу]л\.\s?[^,\n]+)/); if(ct) f.city=ct[0].replace(/[,.;!]+$/,'');
  const cs = txt.match(/(?:сейчас|стоит|стоят|есть|старая|старой|переход\S* с|был\S*)\s+(?:касса\s+|кассы\s+)?(АТОЛ|Эвотор|Штрих\S*|Меркури\S*|iiko|1С|МойСклад|r_keeper|Frontol|amoCRM|Битрикс\S*|Excel)/i); if(cs) f.currentSystem=cs[1];
  const dl = low.match(/(до конца \S+|к \S+ числу|за \d+ (недел\S+|месяц\S+|дн\S+)|в течение \S+ \S+|срочно|на этой неделе|в этом месяце|к открытию|в следующем месяце|к новому году|в \S+ квартале)/); if(dl) f.deadline=dl[0];
  // direction & intent
  const lastClient = (lastMsg(l)||{}).text||''; const lc=lastClient.toLowerCase();
  const support = RE_SUPPORT.test(low) && !/(открыва|хотим|нужн\S* (новую|касс|внедр))/.test(lc.slice(0,40));
  if(support) f.direction='Сервис и техподдержка';
  else if(/(сбис|saby|эдо\b|электронн\S* документооборот|отчетност|отчётност|кэп|эцп|электронн\S* подпис|edi\b|tms|эпд|presto|лицензи)/.test(low)) f.direction='СБИС лицензии (Saby)';
  else if(/(crm|битрикс|amo|амо|бот|сайт|лендинг|ии-|ии |нейросет|интеграц.*(телефон|маркетплейс)|отдел продаж|автоматизац.*(заяв|продаж))/.test(low)) f.direction='Digital: CRM, боты, ИИ';
  else if(/эвотор|evotor/.test(low)) f.direction='Эвотор';
  else if(/(касс|ккт|егаис|маркиров|фн|офд|сканер|весы|тсд|iiko|1с:? ?розниц|принтер)/.test(low)) f.direction='Кассы и оборудование';
  const merged = {...leadFacts(l), ...Object.fromEntries(Object.entries(f).filter(([,v])=>v))};
  if(!merged.task){ const firstClient=(l.messages||[]).find(m=>m.from==='client'); if(firstClient) f.task=firstClient.text.replace(/^(здравствуйте|добрый (день|вечер)|привет)[!,.]?\s*/i,'').slice(0,110); }
  const handoff = /(живого|человек[ау]|позовите|оператор|жалоб|ужасн|недовол|тендер|аукцион|44-фз|223-фз|госзакуп|нмцк)/.test(lc) || (merged.budget && merged.budget>S.settings.handoffBudget);
  const agreed = /(давайте|подходит|согласен|согласна|договорились|ок[,.! ]|хорошо|удобно|приеду|подъеду)/.test(lc) && /(понедельник|вторник|сред|четверг|пятниц|суббот|завтра|послезавтра|\d{1,2}[:.]\d{2}|в \d{1,2}\b|\d{1,2}\s?(числа|ноября|декабря|января))/.test(lc);
  const notTarget = /(ищу работу|ваканси|резюме|реклам[ау] предлага)/.test(lc);
  const dig = merged.direction==='Digital: CRM, боты, ИИ';
  const sab = merged.direction==='СБИС лицензии (Saby)';
  const want = sab
    ? [['name','Подскажите, как к Вам обращаться?'],['company','На какую организацию (ИП/ООО) оформляем?'],['requirements','Какие модули СБИС нужны: ЭДО, отчётность, EDI, ОФД, Retail/Presto, TMS?'],['points','Сколько юрлиц и пользователей будет работать?'],['deadline','Когда истекает текущая лицензия — или подключаемся впервые?']]
    : dig
    ? [['name','Подскажите, как к Вам обращаться?'],['businessType','Чем занимается компания?'],['points','Сколько сотрудников будет работать в системе?'],['currentSystem','Что используете сейчас для учёта клиентов и заявок?'],['requirements','Что важно подключить: телефонию, мессенджеры, 1С, сайт?'],['deadline','Когда хотите запуститься?']]
    : [['name','Подскажите, как к Вам обращаться?'],['businessType','Какой у Вас бизнес: магазин, кафе, аптека, услуги?'],['points','Сколько точек и касс нужно?'],['requirements','Нужны ли ЕГАИС (алкоголь/пиво), маркировка, 1С или эквайринг?'],['city','В каком городе точка?'],['currentSystem','Что стоит сейчас — или открываетесь с нуля?'],['deadline','К какому сроку нужно запуститься?']];
  const filled = want.filter(([k])=>merged[k]).length;
  const score = support ? 50 : Math.min(100, Math.round(filled/want.length*75 + (merged.phone?10:0) + (merged.budget?10:0) + (merged.inn?5:0)));
  const greet = (l.messages||[]).filter(m=>m.from==='ai').length===0 ? `Здравствуйте${merged.name?', '+merged.name:''}! ` : '';
  let reply='', meetingType = sab?'созвон с менеджером':dig?'созвон-аудит':(merged.city && !/владивосток|речк|светлан|эгершельд|чуркин|седанк|патрокл|ул\./i.test(merged.city)?'выезд инженера':'демо в офисе');
  if(handoff) reply = greet+'Спасибо! Подключаю к диалогу руководителя отдела продаж — он свяжется с Вами в ближайшее время.';
  else if(notTarget) reply = 'Спасибо за сообщение! Этот канал — для заявок по кассам, Эвотор и автоматизации. По другим вопросам напишите на vl@worldcashbox.ru.';
  else if(support) reply = greet+'Сочувствуем, сейчас поможем. Пока подключается инженер техподдержки (до 30 минут), попробуйте:\n1) перезагрузить кассу;\n2) проверить интернет — без него чеки не уходят в ОФД;\n3) в меню кассы проверить срок ФН и ключа ОФД.\nЕсли ошибка останется — пришлите фото экрана сюда.';
  else if(agreed) reply = `Отлично, записал! ${meetingType==='демо в офисе'?'Ждём Вас в офисе: Владивосток, Толстого, 32а, офис 308.':meetingType==='созвон-аудит'?'Специалист Digital позвонит в согласованное время.':'Инженер приедет в согласованное время.'} Накануне пришлю напоминание.`;
  else {
    const miss = want.filter(([k])=>!merged[k]);
    const offer = sab ? `Подготовлю счёт на нужные лицензии СБИС. Удобно созвониться ${fmtD(now()+DAY)} в 11:00 или ${fmtD(now()+DAY)} в 15:00, чтобы подтвердить состав?` : dig ? `Предлагаю бесплатный созвон-аудит на 30 минут: ${fmtD(now()+DAY)} в 11:00 или ${fmtD(now()+2*DAY)} в 15:00 — как удобнее?` : meetingType==='выезд инженера' ? `Предлагаю выезд инженера: ${fmtD(now()+DAY)} в 11:00 или ${fmtD(now()+2*DAY)} в 15:00 — как удобнее?` : `Приглашаю на демонстрацию касс в офис на Толстого, 32а: ${fmtD(now()+DAY)} в 11:00 или ${fmtD(now()+2*DAY)} в 15:00. Или можем приехать к Вам — как удобнее?`;
    if(miss.length>2) reply = greet+miss.slice(0,2).map(x=>x[1]).join(' ');
    else if(miss.length) reply = greet+'Спасибо, почти всё понятно. '+miss[0][1];
    else reply = greet+'Спасибо, картина ясна — подберём комплект под Вашу задачу. '+offer;
  }
  return {reply, intent:support?'support':'sales', fields:f, score, summary:`${merged.name||'Клиент'}${merged.company?' ('+merged.company+')':''}${merged.direction?' · '+merged.direction:''}: ${(merged.task||'запрос уточняется').slice(0,90)}${merged.businessType?'; '+merged.businessType:''}${merged.city?', '+merged.city:''}.`,
    nextAction: support?'Инженеру: связаться с клиентом в течение 30 минут':agreed?'Подтвердить встречу исполнителю':handoff?'Срочно подключиться к диалогу':'Дособрать данные квалификации',
    meetingAgreed:agreed && !support, meetingDate: agreed?lastClient.slice(0,80):'', meetingType,
    handoff, handoffReason: handoff?'Сработал триггер передачи (запрос человека / госзакупка / крупный бюджет)':'', notTarget};
}

/* -------- main agent run -------- */
async function assignBb(leadId){
  const l = S.leads.find(x=>x.id===leadId); if(!l) return;
  const auth = platformAuth(); if(!auth){ toast('Войдите в стол'); return; }
  const sel = crmRoot().querySelector('#bbProv');
  const provider = sel ? sel.value : '';
  if(!provider){ toast('В bb нет вошедшего агента'); return; }
  const note = ((crmRoot().querySelector('#cmpText')||{}).value||'').trim();
  const prompt = [`Сделка: ${l.name||l.phone||l.id}`, l.company?`Компания: ${l.company}`:'', l.task?`Задача клиента: ${l.task}`:'', note?`Поручение менеджера: ${note}`:'Вести сделку по переписке.', 'Переписка:', convo(l)].filter(Boolean).join('\n');
  const r = await deskFetch('/api/v1/desk/bb/threads', {
    method:'POST',
    headers:{'Content-Type':'application/json', Authorization:'Bearer '+auth.access_token, 'X-Org-Id':auth.org_id},
    body: JSON.stringify({provider_id: provider, title: String(l.name||'Сделка').slice(0,120), prompt}),
  });
  if(!r.ok){ toast((await r.text()).slice(0,180)); return; }
  const data = await r.json();
  const x = clone(l);
  const name = (S.bbProviders.find(p=>p.id===provider)||{}).name || data.providerId || 'bb';
  addLog(x, 'Поручено агенту bb: '+name, 'Менеджер');
  saveLead(x);
  toast('Задача ушла в bb');
}
async function runAgent(leadId, trigger, opts){
  opts=opts||{};
  if(!S.agentsAutoreply && !opts.draftOnly) return;
  if(S.busy[leadId]) return;
  let l = S.leads.find(x=>x.id===leadId); if(!l) return;
  S.busy[leadId]=true; render();
  let r, src='claude';
  const attempts = S.platform ? 2 : 1;
  for(let i=0;i<attempts;i++){
    try{ r = await askAI(agentPrompt(l, trigger), leadId); break; }
    catch(e){ r=null; if(i+1<attempts) await new Promise(res=>setTimeout(res, 600)); }
  }
  S.busy[leadId]=false;
  l = clone(S.leads.find(x=>x.id===leadId)||l);
  if(!r || typeof r!=='object'){
    if(S.platform){
      addMsg(l,'system','Александр не успел ответить. Напишите ещё раз — ответит он, не заготовка.');
      saveLead(l); render(); return;
    }
    r = heuristic(l); src='rules';
  }
  await applyAgent(l, r, src, opts);
}
async function applyAgent(l, r, src, opts){
  const f = r.fields||{}; const changed=[];
  for(const k of FIELD_KEYS){
    if(k==='budget') continue;
    if(k==='direction' && f.direction && !DIRS.includes(f.direction)) continue;
    if(f[k] && String(f[k]).trim() && String(f[k])!==String(l[k]||'')){ l[k]=String(f[k]).trim(); changed.push(k); }
  }
  if(f.budget){ const b=parseBudget(f.budget); if(b && b!==l.budget){ l.budget=b; changed.push('budget'); } }
  if(r.intent==='support' && rule('r_support')) l.direction='Сервис и техподдержка';
  if(rule('r_qualify')){
    if(typeof r.score==='number') l.score=Math.max(0,Math.min(100,Math.round(r.score)));
    if(opts.reanalyze){ l.aiSummaryLocked=false; l.nextActionState='pending'; l.nextDisagree=false; }
    if(r.summary && !l.aiSummaryLocked) l.aiSummary=r.summary;
    if(r.nextAction && l.nextActionState!=='custom'){ l.nextAction=r.nextAction; l.nextActionAi=r.nextAction; l.nextActionState='pending'; l.nextDisagree=false; }
    if(changed.length) addLog(l, 'ИИ заполнил поля: '+changed.map(k=>FIELD_N[k]||k).join(', '), 'ai');
  }
  if(rule('r_route') && l.direction && !l.owner){ l.owner=pickMgr(l); addLog(l,`Направление «${l.direction}» → ответственный: ${l.owner}`); }
  const canSend = S.agentsAutoreply && S.agentsMessengerWrite && !opts.draftOnly && S.settings.autopilot && l.autopilot && rule('r_autoreply');
  const doc = r.document && r.document.url ? {file:r.document.url, fileName:r.document.name} : null;
  if(r.reply && String(r.reply).trim()){
    if(canSend){ addMsg(l,'ai',String(r.reply).trim(), Object.assign({src, who:r.agentName||''}, doc||{})); l.draft=''; l.pendingFile=''; l.pendingName=''; }
    else { l.draft=String(r.reply).trim(); l.draftAi=l.draft; l.pendingFile=doc?doc.file:''; l.pendingName=doc?doc.fileName:''; }
  }
  if(r.notTarget){ l.flags=l.flags||{}; l.flags.notTarget=true; addLog(l,'ИИ пометил обращение как нецелевое','ai'); }
  if(r.handoff && rule('r_handoff') && !l.handoff){
    l.handoff=true; l.autopilot=false;
    addTask(l, 'Срочно подключиться к диалогу: '+(r.handoffReason||'запрос клиента'), 10, rop());
    addMsg(l,'system','Подключаю коллегу из офиса: '+(r.handoffReason||'запрос клиента'));
    addLog(l,'Эскалация руководителю: '+(r.handoffReason||''),'ai');
  }
  const who = r.agentName || 'Александр';
  if(Array.isArray(r.items) && r.items.some(i=>Number(i.price)>0)){
    l.docs = {tz: r.summary || 'Коммерческое предложение', items: r.items.map(i=>({name:String(i.name||''), unit:String(i.unit||'шт'), qty:Number(i.qty)||1, price:Number(i.price)||0})), note:'Цены с worldcashbox.ru', createdAt:now()};
  }
  const stageIds = new Set(STAGES.map(s=>s.id));
  let next = stageIds.has(r.stage) ? r.stage : '';
  if(r.document && r.document.kind==='invoice' && !['invoice','deploy','won','lost'].includes(next)) next='invoice';
  if(r.document && r.document.kind==='proposal' && !['proposal','invoice','deploy','won','lost'].includes(next)) next='proposal';
  if(next && next!==l.stage && rule('r_qualify')){
    await moveStage(l, next, who, {silent:true, quiet:true});
  } else if(r.intent==='support' && rule('r_support') && ['new','qual'].includes(l.stage)){
    await moveStage(l,'ticket',who);
  } else if(!next) {
    if(rule('r_qualify') && l.stage==='new' && !r.notTarget){ await moveStage(l,'qual',who,{silent:true}); }
    if(r.meetingAgreed && rule('r_meeting') && ['new','qual'].includes(l.stage)){
      await moveStage(l,'solution',who,{date:r.meetingDate||'', type:r.meetingType||''});
    }
  }
  saveLead(l);
}

/* -------- solution & estimate generation -------- */
async function generateEstimate(l){
  const prompt = `Ты — технический специалист компании ${S.settings.companyName}. ${S.settings.profile}
Товары, услуги и известные цены:
${S.settings.services}
Клиент (JSON): ${JSON.stringify(leadFacts(l))}
Резюме: ${l.aiSummary||''}
Переписка и звонки:
${convo(l,30)}

${isDigital(l)?'Составь концепцию внедрения (CRM/боты/ИИ/интеграции): цели, воронки, интеграции, этапы, сроки. Смета — по этапам работ.':'Подбери комплект: касса/смарт-терминал (Эвотор или АТОЛ — по задаче), ФН (15 или 36 мес. — по типу бизнеса: подакцизка/ОСН — 15), ключ ОФД, сканер/весы/принтер этикеток/ТСД по необходимости, ПО (1С:Розница, iiko и т.п.), услуги: регистрация ККТ в ФНС, подключение ЕГАИС/маркировки, выезд и обучение. Количество — по числу точек/касс.'}
ВАЖНО: если в конце запроса есть каталог worldcashbox.ru, ставь цены оттуда. Иначе price=0. Ничего не выдумывай.
Верни ТОЛЬКО JSON:
{"tz":"Подбор решения: задача, состав комплекта/работ и почему, этапы и сроки — простым текстом с пунктами",
 "items":[{"name":"","unit":"шт|компл|мес|усл","qty":1,"price":0}],
 "note":"что уточнить и какие цены подставить из прайса"}`;
  let r;
  try{ r = await askAI(prompt); }catch(e){ r=null; }
  if(!r || !Array.isArray(r.items)){
    const wn={одн:1,оди:1,дв:2,тр:3,че:4,пя:5}; const pm=String(l.points||'').toLowerCase(); const n = Math.max(1, parseInt((pm.match(/\d+/)||[])[0]||'',10) || wn[pm.slice(0,3)] || wn[pm.slice(0,2)] || 1);
    const req=(l.requirements||'').toLowerCase();
    if(isSaby(l)){
      const mods=(l.requirements||'ЭДО').split(/,\s*/).filter(Boolean);
      r={tz:`Подбор лицензий СБИС (шаблон)\n1. Организация: ${l.company||'уточнить'}${l.inn?' (ИНН '+l.inn+')':''}.\n2. Модули: ${mods.join(', ')}.\n3. Юрлиц / пользователей: ${l.points||'уточнить'}.\n4. Срок: 12 месяцев${l.deadline?'; текущая лицензия — '+l.deadline:''}.\n5. Подключение, настройка кабинета, обучение. Продление напомним за 30 дней.`,
        items:[...mods.map(m=>{ const k=m.toLowerCase(); const nm=/эдо|docs/.test(k)?'Docs':/отч/.test(k)?'Отчётность':/edi/.test(k)?'EDI':/офд|ofd/.test(k)?'OFD':/presto/.test(k)?'Presto':/retail/.test(k)?'Retail':/tms|эпд/.test(k)?'TMS':/кэп|подпис/.test(k)?'электронная подпись':m.replace(/\s*\(.*\)/,''); return {name:'Права использования Saby '+nm,unit:'шт',qty:1,price:0}; }),{name:'Настройка кабинета Saby и обучение',unit:'усл',qty:1,price:0}],
        note:'Цены подставляются из каталога («Права использования Saby…») или прайса.'};
    } else if(isDigital(l)){
      r={tz:`Подбор решения (шаблон)\n1. Задача: ${l.task||'автоматизация продаж'}.\n2. Платформа: Битрикс24 или amoCRM — по итогам аудита.\n3. Состав: воронки и роботы, подключение мессенджеров и телефонии, чат-бот, ИИ-ассистент, интеграция с 1С, обучение.\n4. Пользователей: ${l.points||'уточнить'}.\n5. Срок типового внедрения — около 4 недель.`,
        items:[{name:'Аудит процессов и ТЗ',unit:'усл',qty:1,price:0},{name:'Внедрение CRM: воронки, роботы, права',unit:'усл',qty:1,price:0},{name:'Подключение мессенджеров и телефонии',unit:'усл',qty:1,price:0},{name:'Чат-бот / ИИ-ассистент',unit:'усл',qty:1,price:0},{name:'Интеграция с 1С',unit:'усл',qty:1,price:0},{name:'Обучение и сопровождение первого месяца',unit:'усл',qty:1,price:0}],
        note:'Шаблон (ИИ недоступен). Первая консультация бесплатно, стоимость фиксируется в ТЗ — менеджер Digital заполняет цены.'};
    } else {
      const fn15 = /егаис|пив|алкогол/.test(req+' '+(l.businessType||'').toLowerCase());
      const items=[{name:(l.direction==='Эвотор'?'Смарт-терминал Эвотор':'Онлайн-касса (Эвотор / АТОЛ — по задаче)'),unit:'шт',qty:n,price:0},{name:`Фискальный накопитель на ${fn15?15:36} мес.`,unit:'шт',qty:n,price:0},{name:'Ключ ОФД',unit:'мес',qty:12*n,price:450},{name:'Регистрация ККТ в ФНС',unit:'усл',qty:n,price:0}];
      if(/сканер|маркиров|егаис/.test(req)) items.push({name:'Сканер 2D',unit:'шт',qty:n,price:0});
      if(/егаис/.test(req)) items.push({name:'Подключение ЕГАИС',unit:'усл',qty:1,price:0});
      if(/маркиров/.test(req)) items.push({name:'Настройка маркировки «Честный знак», модуль ТС ПИоТ',unit:'усл',qty:1,price:0});
      if(/тсд/.test(req)) items.push({name:'ТСД DataMobile / Mindeo',unit:'шт',qty:1,price:0});
      if(/весы/.test(req)) items.push({name:'Весы',unit:'шт',qty:1,price:0});
      if(/1с/.test(req)) items.push({name:'1С:Розница 8 (базовая)',unit:'шт',qty:1,price:3685});
      if(/iiko/.test(req)) items.push({name:'iiko: лицензии и настройка',unit:'компл',qty:1,price:0});
      items.push({name:'Чековая лента 80×70',unit:'шт',qty:10*n,price:154},{name:'Выезд инженера, установка, обучение кассиров',unit:'усл',qty:1,price:0});
      r={tz:`Подбор решения (шаблон)\n1. Бизнес: ${l.businessType||'—'}, ${l.city||'город уточнить'}; точек/касс: ${l.points||'1'}.\n2. Задача: ${l.task||'автоматизация кассовой зоны'}.\n3. Требования: ${l.requirements||'уточнить'}.\n4. Сейчас стоит: ${l.currentSystem||'открытие с нуля'}.\n5. Работы: поставка, регистрация ККТ в ФНС, ОФД${/егаис/.test(req)?', ЕГАИС':''}${/маркиров/.test(req)?', маркировка':''}, установка и обучение. Техподдержка 24/7.`,items,note:'Шаблон (ИИ недоступен). Позиции с ценой 0 — подставить из актуального прайса и акций производителя.'};
    }
  }
  r.items = priceFromCatalog(r.items.map(i=>({name:String(i.name||''),unit:String(i.unit||'шт'),qty:Number(i.qty)||1,price:Number(i.price)||0})));
  if(LOCALDATA.catalog.length){ const n=r.items.filter(i=>i.fromCatalog).length; r.note=(r.note?r.note+' ':'')+`Цены из каталога Saby: ${n} из ${r.items.length} поз.`; }
  return {tz:String(r.tz||''), items:r.items, note:String(r.note||''), createdAt:now()};
}
const estTotal = d=>d&&d.items?d.items.reduce((s,i)=>s+i.qty*i.price,0):0;

/* ============================ AUTOMATION ENGINE ============================ */
async function moveStage(l, to, by, ctx){
  ctx=ctx||{};
  if(l.stage===to) return;
  const from=l.stage; l.stage=to; l.stageAt=now();
  addLog(l, `Стадия: ${STAGE[from].name} → ${STAGE[to].name}`, by||'auto');
  if(!ctx.silent) addMsg(l,'system',`Сделка переведена в «${STAGE[to].name}»${by?' · '+by:''}`);
  await onEnter(l, to, ctx);
  applyStageSla(l, to);
}
function applyStageSla(l, to){
  const days = Number((S.settings.stageSla||{})[to]);
  if(!(days>0)){ l.stageDue=null; return; }
  const dueMin = Math.max(30, Math.round(days*24*60));
  l.stageDue = now()+dueMin*60000;
  (l.tasks||[]).forEach(t=>{ if(t.auto && t.stageSla && !t.done) t.done=true; });
  const who = l.owner || pickMgr(l) || 'Менеджер';
  addTask(l, `Срок этапа «${STAGE[to].name}»: ${days} дн.`, dueMin, who, true);
  const t = (l.tasks||[])[(l.tasks||[]).length-1];
  if(t) t.stageSla = to;
  addLog(l, `Автосрок этапа: ${days} дн. (до ${fmtT(l.stageDue)})`);
}
function clientNotify(l, text){
  if(S.agentsAutoreply && S.agentsMessengerWrite && S.settings.autopilot && l.autopilot && l.channel!=='call') addMsg(l,'ai',text,{src:'auto'});
  else if(l.channel!=='call') l.draft = text;
}
async function onEnter(l, to, ctx){
  if(ctx.quiet) return;
  if(to==='solution'){
    if(rule('r_meeting')){
      const type = ctx.type || (isDigital(l)?'созвон-аудит':'демо в офисе');
      const who = type==='созвон-аудит' ? pickEng(l) : type==='выезд инженера' ? pickEng(l) : (l.owner||pickMgr(l));
      if(ctx.date || ctx.type) addTask(l, `${type[0].toUpperCase()+type.slice(1)}${ctx.date?' — '+ctx.date:''}${type==='выезд инженера'?'. Адрес: '+(l.city||'уточнить'):''}`, 24*60, who);
      addTask(l, 'Напомнить клиенту о встрече за 24 ч (авто)', 12*60, 'ИИ-агент');
      l.engineer = pickEng(l);
    }
    if(rule('r_estimate')){
      S.busy[l.id]=true; render();
      l.docs = await generateEstimate(l);
      S.busy[l.id]=false;
      addTask(l, 'Проверить подбор от ИИ и подставить цены из прайса', 4*60, l.owner||pickMgr(l));
      addMsg(l,'system',`ИИ подготовил подбор решения и смету (${l.docs.items.length} поз.${estTotal(l.docs)?', '+money(estTotal(l.docs))+' по известным ценам':''})`);
      addLog(l,'Сгенерированы подбор решения и смета','ai');
    }
  }
  if(to==='proposal' && rule('r_proposal')){
    const sum = estTotal(l.docs);
    clientNotify(l, `${l.name?l.name+', ':''}направляем коммерческое предложение${sum?` на ${money(sum)}`:''}: ${isDigital(l)?'состав работ по внедрению, этапы и сроки':'комплект оборудования, регистрация и настройка под ключ, техподдержка 24/7'}. Если удобно — разберём КП по телефону за 10 минут.`);
    l.followupAt = now()+3*DAY; l.flags=l.flags||{}; l.flags.followupDone=false;
    if(sum && !l.budget) l.budget=sum;
    addTask(l,'Созвониться с клиентом по КП',2*24*60, l.owner||pickMgr(l));
  }
  if(to==='invoice' && rule('r_invoice')){
    if(l.skipInvoice || l.onContract){
      addMsg(l,'system','Клиент на договоре — счёт не выставляем. Можно сразу создать задачу инженерии.');
      addLog(l,'На договоре: этап «Счёт / договор» без автозадачи на счёт','auto');
      l.flags=l.flags||{}; l.flags.invoiceReminded=true;
    } else {
    addTask(l, isDigital(l)?'Подготовить договор и ТЗ, выставить счёт на предоплату':'Выставить счёт в СБИС', 30, l.owner||authManagerName()||pickMgr(l));
    clientNotify(l, isDigital(l)?'Спасибо за решение! Сегодня пришлём договор с ТЗ и счёт на предоплату.':'Спасибо за решение! Счёт отправим в течение часа, оборудование уже резервируем на складе. Для регистрации кассы понадобится КЭП руководителя.');
    l.invoiceAt=now(); l.flags=l.flags||{}; l.flags.invoiceReminded=false;
    }
  }
  if(to==='deploy' && rule('r_deploy')){
    if(isSaby(l)){
      addTask(l,'Активировать лицензии Saby в кабинете клиента',4*60,l.owner||pickMgr(l));
      if(/кэп|подпис/i.test(l.requirements||'')) addTask(l,'Выпустить КЭП: записать клиента на идентификацию',24*60,l.owner||pickMgr(l));
      addTask(l,'Настроить кабинет (ЭДО/отчётность), провести обучение',2*24*60,pickEng(l));
      clientNotify(l,'Оплату получили, спасибо! Активируем лицензии СБИС сегодня, затем поможем настроить кабинет. Если нужна электронная подпись — подскажем, как её получить.');
    } else if(isDigital(l)){
      const e=pickEng(l);
      addTask(l,'Стартовый созвон, доступы, календарный план',24*60,e);
      addTask(l,'Внедрение: воронки, роботы, интеграции',14*24*60,e);
      addTask(l,'Обучение команды клиента и запуск',28*24*60,e);
      clientNotify(l,'Оплату получили, спасибо! Специалист Digital свяжется сегодня, чтобы согласовать стартовый созвон и доступы. Типовое внедрение — около 4 недель, буду присылать статусы сюда.');
    } else if(l.topic==='diag'){
      const e=pickEng(l);
      addTask(l,'Диагностика кассы: проверить неисправность и сообщить результат',24*60,e);
      clientNotify(l,'Оплату получили, спасибо! Инженер свяжется по диагностике кассы и сообщит результат.');
    } else {
      const e=pickEng(l), req=(l.requirements||'').toLowerCase();
      addTask(l,'Отгрузка оборудования / резерв со склада',4*60,'Склад');
      addTask(l,'Регистрация ККТ в ФНС (КЭП клиента) и подключение ОФД',24*60,e);
      if(/егаис/.test(req)) addTask(l,'Подключение ЕГАИС',2*24*60,e);
      if(/маркиров/.test(req)) addTask(l,'Настройка маркировки «Честный знак» и ТС ПИоТ',2*24*60,e);
      addTask(l,'Выезд: установка, настройка, обучение кассиров',3*24*60,e);
      clientNotify(l,'Оплату получили, спасибо! Инженер свяжется, чтобы согласовать время установки. Подготовьте, пожалуйста, КЭП руководителя — он нужен для регистрации кассы в ФНС.');
    }
  }
  if(to==='won' && rule('r_won')){
    addTask(l,'Закрывающие документы (УПД / акт) через ЭДО Saby',24*60,accountant());
    addTask(l, isDigital(l)?'Предложить договор сопровождения CRM':'Предложить абонентскую техподдержку 24/7',14*24*60, l.owner||pickMgr(l));
    if(isSaby(l) && rule('r_renewal')){ l.licUntil = now()+365*DAY; addLog(l,`Лицензии Saby до ${fmtDY(l.licUntil)} — продление напомним за 30 дней`); }
    if(isKassa(l) && rule('r_renewal')){
      const fn15 = /егаис|пив|алкогол/.test(((l.requirements||'')+' '+(l.businessType||'')).toLowerCase());
      l.ofdUntil = now()+365*DAY; l.fnUntil = now()+(fn15?15:36)*30*DAY;
      addLog(l,`Сроки для продлений: ОФД до ${fmtDY(l.ofdUntil)}, ФН до ${fmtDY(l.fnUntil)}`);
    }
    clientNotify(l,'Всё запущено — спасибо, что выбрали WorldCashbox! Будем благодарны за короткий отзыв. Техподдержка — в этом чате, круглосуточно. О сроках ФН и ОФД напомним заранее.');
  }
  if(to==='ticket' && rule('r_support')){
    l.direction='Сервис и техподдержка';
    addTask(l,'Тикет: связаться с клиентом и устранить неисправность',30,members('support')[0]||leastLoaded('engineer'));
    addTask(l,'Контроль SLA тикета (эскалация, если не решён за 2 ч)',120,members('techlead')[0]||rop());
    addLog(l,'Создан сервисный тикет (SLA 30 мин)');
  }
  if(to==='lost' && rule('r_lost')){
    clientNotify(l,'Жаль, что в этот раз не сложилось. Подскажите, что повлияло на решение — цена, сроки или выбрали другое решение? Это поможет нам стать лучше.');
    addTask(l,'Повторный контакт: актуальна ли задача',90*24*60, l.owner||pickMgr(l));
  }
}
async function runTimers(manual){
  let n=0;
  for(const orig of S.leads.slice()){
    let l=null; const get=()=>l||(l=clone(orig));
    const t=now(), fl=orig.flags||{};
    if(rule('r_proposal') && orig.stage==='proposal' && orig.followupAt && t>=orig.followupAt && !fl.followupDone && lastClientTs(orig)<(orig.stageAt||0)){
      const x=get(); x.flags=x.flags||{}; x.flags.followupDone=true;
      clientNotify(x, `${x.name?x.name+', ':''}добрый день! Удалось посмотреть КП? Если нужно — скорректируем комплект под бюджет или покажем кассы вживую в офисе на Толстого, 32а.`);
      addLog(x,'Дожим КП: напоминание через 3 дня'); n++;
    }
    if(rule('r_invoice') && orig.stage==='invoice' && orig.invoiceAt && t-orig.invoiceAt>=2*DAY && !fl.invoiceReminded && !(orig.skipInvoice||orig.onContract)){
      const x=get(); x.flags=x.flags||{}; x.flags.invoiceReminded=true;
      clientNotify(x,'Добрый день! Напоминаем о счёте. Как только поступит оплата, сразу назначим установку. Если нужен счёт на другое юрлицо или ИП — напишите.');
      addTask(x,'Проверить оплату по счёту',60,x.owner||pickMgr(x)); addLog(x,'Контроль оплаты: напоминание через 2 дня'); n++;
    }
    if(rule('r_reactivate') && ['new','qual'].includes(orig.stage) && t-(orig.updatedAt||t)>=7*DAY && !fl.reactivated){
      const x=get(); x.flags=x.flags||{}; x.flags.reactivated=true;
      clientNotify(x, `Здравствуйте${x.name?', '+x.name:''}! Напоминаю о Вашем запросе${x.task?' («'+x.task.slice(0,60)+'»)':''}. Задача ещё актуальна? Могу подобрать решение и записать на демонстрацию.`);
      addLog(x,'Реактивация: 7 дней без активности'); n++;
    }
    if(rule('r_renewal') && orig.stage==='won'){
      if(orig.ofdUntil && t>=orig.ofdUntil-30*DAY && !fl.ofdNotified){
        const x=get(); x.flags=x.flags||{}; x.flags.ofdNotified=true; const d=Math.max(0,Math.round((x.ofdUntil-t)/DAY));
        clientNotify(x,`Здравствуйте${x.name?', '+x.name:''}! Через ${d} дн. заканчивается ключ ОФД на Вашей кассе — без него чеки перестанут уходить в налоговую. Продлить на 12 месяцев? Выставим счёт и активируем удалённо.`);
        addTask(x,'Продление ОФД: выставить счёт и активировать ключ',24*60,x.owner||pickMgr(x)); addLog(x,'Продление ОФД: клиент уведомлён за 30 дней'); n++;
      }
      if(orig.licUntil && t>=orig.licUntil-30*DAY && !fl.licNotified){
        const x=get(); x.flags=x.flags||{}; x.flags.licNotified=true; const d=Math.max(0,Math.round((x.licUntil-t)/DAY));
        clientNotify(x,`Здравствуйте${x.name?', '+x.name:''}! Через ${d} дн. заканчивается лицензия СБИС${x.requirements?' ('+x.requirements+')':''}. Продлить на 12 месяцев? Выставим счёт, продление без перерыва в работе.`);
        addTask(x,'Продление лицензий Saby: выставить счёт',24*60,x.owner||pickMgr(x)); addLog(x,'Продление Saby: клиент уведомлён за 30 дней'); n++;
      }
      if(orig.fnUntil && t>=orig.fnUntil-30*DAY && !fl.fnNotified){
        const x=get(); x.flags=x.flags||{}; x.flags.fnNotified=true; const d=Math.max(0,Math.round((x.fnUntil-t)/DAY));
        clientNotify(x,`Здравствуйте${x.name?', '+x.name:''}! Через ${d} дн. истекает срок фискального накопителя. Предлагаем заранее заменить ФН и перерегистрировать кассу — инженер приедет в удобное время, работа точки не остановится.`);
        addTask(x,'Замена ФН и перерегистрация ККТ: счёт и выезд',3*24*60,pickEng(x)); addLog(x,'Замена ФН: клиент уведомлён за 30 дней'); n++;
      }
    }
    (orig.tasks||[]).forEach((tk,i)=>{ if(!tk.done && /Напомнить клиенту о встрече/.test(tk.title) && t>=tk.due){ const x=get(); x.tasks[i].done=true; clientNotify(x,`Напоминаем о завтрашней встрече${isDigital(x)?' (созвон-аудит)':''}. Если планы изменились — напишите, перенесём.`); addLog(x,'Напоминание о встрече отправлено'); n++; } });
    if(l) saveLead(l);
  }
  if(manual) toast(n?`Автоматизации по таймерам: ${n} действий`:'Таймеры проверены — действий нет');
}

/* ============================ INCOMING (simulated webhooks) ============================ */
const PRESETS = [
  {ch:'max', name:'Алексей', handle:'max:alexey_market', text:'Здравствуйте! Открываю продуктовый магазин на Второй Речке, будет пиво — нужна касса с ЕГАИС и маркировкой. Что посоветуете?'},
  {ch:'tg', name:'Марина', handle:'@marina_coffee', text:'Добрый день, меня зовут Марина. У нас кофейня, 2 точки во Владивостоке. Хотим Эвотор, чтобы видеть продажи с телефона. Сейчас стоит старая касса АТОЛ.'},
  {ch:'wa', name:'Ирина', handle:'+7 914 700-31-22', text:'Касса Эвотор не пробивает чеки, пишет ошибку ОФД. Помогите срочно, очередь стоит!'},
  {ch:'site', name:'Дмитрий', handle:'site:dv-logistic', text:'Заявка с сайта digital.worldcashbox.ru: нужно внедрить Битрикс24 для отдела продаж 8 человек, подключить телефонию и чат-бота в Telegram. ООО «ДВ-Логистик», Дмитрий.'},
  {ch:'max', name:'Ольга', handle:'max:olga_pharm', text:'Здравствуйте, это Ольга из ООО «Фарма-Плюс». Аптека в Уссурийске, 3 кассы, нужна маркировка лекарств и ТСД для приёмки. Бюджет около 300 тыс.'},
  {ch:'max', name:'Наталья', handle:'max:natalia_buh', text:'Добрый день! У нас заканчивается лицензия СБИС на отчётность и ЭДО в декабре, ООО «Приморье-Трейд», 2 пользователя. Хотим продлить и добавить EDI для сетей.'},
  {ch:'tg', name:'Игорь', handle:'@igor_zakupki', text:'Здравствуйте, у нас аукцион по 44-ФЗ на поставку 15 ККТ для школьных столовых, нужно КП для обоснования НМЦК.'},
];
function incomingMessage(ch, contact, text){
  let l = findLeadByContact(ch, contact.handle, contact.phone);
  let isNew=false;
  if(!l){ l=newLead(ch, contact); isNew=true; addMsg(l,'system',`Новый лид: ${CH[ch].n}${contact.handle?' · '+contact.handle:''}`); addLog(l,`Лид создан автоматически: ${CH[ch].n}`); }
  else l=clone(l);
  addMsg(l,'client',text); l.unread=true;
  if(LOCAL) attachClient(l);
  saveLead(l);
  if(rule('r_autoreply') || rule('r_qualify')) runAgent(l.id, isNew?'Новое обращение клиента':'Новое сообщение клиента');
  return l;
}
const CALL_PRESETS = [
  {name:'Олег', phone:'+7 924 310-44-18', dur:204, transcript:'Менеджер: WorldCashbox, здравствуйте!\nКлиент: Добрый день, это Олег, ИП Кравцов, магазин стройматериалов в Артёме. ФН на старой кассе АТОЛ заканчивается, думаю перейти на Эвотор, чтобы сразу со сканером и 1С:Розница.\nМенеджер: Сколько касс?\nКлиент: Две. И маркировка у нас тоже есть, часть товара маркированная.\nМенеджер: Сроки?\nКлиент: До конца месяца, пока ФН не кончился. Бюджет — тысяч 150 на всё.\nМенеджер: Предлагаю выезд инженера, посмотрит точку. Четверг в 11 удобно?\nКлиент: Да, четверг в 11 подходит.'},
  {name:'Наталья', phone:'+7 902 771-09-55', dur:96, transcript:'Менеджер: Здравствуйте!\nКлиент: Здравствуйте, я Наталья, ресторан во Владивостоке на Светланской. Хотим iiko и кассы Эвотор, 3 терминала и кухонный принтер, сейчас всё на бумаге.\nМенеджер: Когда открытие?\nКлиент: Через месяц. По бюджету пока не знаю.\nМенеджер: Хорошо, пришлю информацию в мессенджер и предложу время демонстрации.'},
];
async function incomingCall(preset, missed){
  let l = findLeadByContact('call', null, preset.phone);
  const isNew=!l;
  l = isNew ? newLead('call',{name:preset.name, phone:preset.phone}) : clone(l);
  if(isNew){ addMsg(l,'system','Новый лид из телефонии · '+preset.phone); addLog(l,'Лид создан автоматически из телефонии'); }
  const call = {id:uid('c'), ts:now(), dir:'in', missed:!!missed, duration:missed?0:preset.dur, phone:preset.phone, transcript:missed?'':preset.transcript, summary:''};
  l.calls=l.calls||[]; l.calls.push(call);
  if(LOCAL) attachClient(l);
  if(missed){
    addMsg(l,'client','Пропущенный входящий звонок',{kind:'call',callId:call.id,missed:true,summary:'Пропущенный звонок'});
    if(rule('r_missed')){
      addTask(l,'Перезвонить клиенту (пропущенный)',15, l.owner||leastLoaded('sales'));
      if(l.handle && l.channel!=='call') clientNotify(l,'Здравствуйте! Видим Ваш звонок — перезвоним в течение 15 минут. Можете также написать вопрос здесь.');
      else addMsg(l,'system','Автоматизация: задача «перезвонить за 15 мин». Сообщение в MAX/SMS по номеру — после подключения шлюза.');
      addLog(l,'Пропущенный звонок → задача перезвонить');
    }
    l.unread=true; saveLead(l); return l;
  }
  addMsg(l,'client',preset.transcript,{kind:'call',callId:call.id,duration:call.duration,summary:'Входящий звонок, '+Math.round(call.duration/60)+' мин'});
  l.unread=true; saveLead(l);
  if(rule('r_callsum')) await summarizeCall(l.id, call.id);
  return l;
}
async function summarizeCall(leadId, callId){
  const l0=S.leads.find(x=>x.id===leadId); if(!l0) return;
  const call=(l0.calls||[]).find(c=>c.id===callId); if(!call) return;
  S.busy[leadId]=true; render();
  let r, src='claude';
  const prompt = agentPrompt(l0, 'Завершён телефонный звонок. Расшифровка:\n'+call.transcript+'\nСделай резюме звонка (summary), обнови поля. В reply — короткое сообщение клиенту с итогами, или пустая строка, если у клиента нет мессенджера.');
  try{ r=await askAI(prompt); }catch(e){
    const tmp=clone(l0); tmp.messages=[...(tmp.messages||[]),{from:'client',text:call.transcript}]; r=heuristic(tmp); r.reply=''; src='rules';
  }
  S.busy[leadId]=false;
  const l=clone(S.leads.find(x=>x.id===leadId));
  const c=l.calls.find(c=>c.id===callId); c.summary=(r&&r.summary)||'';
  const m=l.messages.find(m=>m.callId===callId); if(m) m.summary='Звонок '+Math.round(c.duration/60)+' мин · '+(c.summary||'');
  addLog(l,'ИИ сделал резюме звонка','ai');
  if(l.channel==='call') r.reply='';
  await applyAgent(l, r||{}, src, {});
}

/* ============================ RENDER ============================ */
function pipeMoreHtml(stageId, more, expanded){
  if(more>0) return `<button type="button" class="btn sm ghost pipe-more" data-pipe-more="${esc(stageId)}">Ещё ${more}</button>`;
  if(expanded) return `<button type="button" class="btn sm ghost pipe-more" data-pipe-more="${esc(stageId)}" data-pipe-reset="1">Свернуть</button>`;
  return '';
}
function paintPipeColumn(col, stageId, listAll){
  if(!col) return false;
  const ls = listAll.filter(l=>l.stage===stageId).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
  const limit = pipeColLimit(stageId);
  const shown = ls.slice(0, limit);
  const more = ls.length - shown.length;
  const sum = ls.reduce((a,l)=>a+(Number(l.budget)||estTotal(l.docs)||0),0);
  const nh = col.querySelector('.colh .n');
  const sh = col.querySelector('.colh .sum');
  if(nh) nh.textContent = String(ls.length);
  if(sh) sh.textContent = sum ? money(sum) : '';
  const cards = col.querySelector('.cards');
  if(!cards) return false;
  const scroll = col.scrollTop;
  cards.innerHTML = shown.map(cardHtml).join('') + pipeMoreHtml(stageId, more, !!(PIPE_MORE[stageId]));
  col.scrollTop = scroll;
  return true;
}
/** Обновить только карточки колонок — без пересборки фильтров и всего #content. */
function softPatchPipeline(){
  const c = $('#content');
  const kanban = c && c.querySelector('.kanban');
  if(!kanban) return false;
  const list = S.leads.filter(l=>leadPass(l,'p_'));
  const shownHint = Array.from(c.querySelectorAll('.small.muted')).find(el=>/^Показано /.test(el.textContent||''));
  if(shownHint){
    if(list.length!==S.leads.length){
      shownHint.textContent = `Показано ${list.length} из ${S.leads.length}`;
      shownHint.style.display='';
    } else {
      shownHint.textContent = '';
      shownHint.style.display='none';
    }
  }
  let ok = true;
  STAGES.forEach(s=>{
    const col = kanban.querySelector('.col[data-stage="'+s.id+'"]');
    if(!paintPipeColumn(col, s.id, list)) ok = false;
  });
  if(!ok) return false;
  bindKanban();
  return true;
}
function render(opts){
  const soft = !!(opts && opts.soft);
  const force = !!(opts && opts.force);
  if(S.openId){
    const open=S.leads.find(x=>x.id===S.openId);
    if(open && !dealVisible(open)) closeDrawer();
  }
  if(S.inboxId){
    const box=S.leads.find(x=>x.id===S.inboxId);
    if(box && !dealVisible(box)) S.inboxId='';
  }
  renderSide(); renderTop();
  ['clock','ffSel','ffBtn'].forEach(id=>{ const el=byId(id); if(el) el.removeAttribute('title'); });
  const v=S.view, c=$('#content'), keep=c&&c.scrollTop;
  // Мягкий refresh воронки: не трогаем фильтры/разметку, только карточки (+ открытая карточка).
  if(soft && !force && v==='pipeline'){
    const patched = softPatchPipeline();
    if(patched){
      if(S.openId) mountWorkspace(S.openId, null);
      fitInbox();
      return;
    }
  }
  if(soft && !force && S.inboxId && v==='inbox'){
    mountWorkspace(S.inboxId, $('#ipane'));
    fitInbox();
    return;
  }
  // Сохраняем скролл колонок воронки — иначе при любом save/snapshot прыгает вверх.
  const colScroll={};
  if(v==='pipeline' && c){
    c.querySelectorAll('.kanban .col').forEach(col=>{
      const id=col.dataset.stage||'';
      if(id) colScroll[id]=col.scrollTop;
    });
  }
  const views={pipeline:viewPipeline,inbox:viewInbox,calls:viewCalls,tasks:viewTasks,renewals:viewRenewals,clients:viewClients,catalog:viewCatalog,team:viewTeam,automation:viewAutomation,dashboard:viewDashboard,integrations:viewIntegrations,settings:viewSettings};
  c.innerHTML = (views[v]||viewPipeline)();
  c.scrollTop = keep;
  if(v==='pipeline'){
    bindKanban();
    c.querySelectorAll('.kanban .col').forEach(col=>{
      const id=col.dataset.stage||'';
      if(id && colScroll[id]!=null) col.scrollTop=colScroll[id];
    });
    if(pipeFirstPaint && S.leads.length){
      pipeFirstPaint = false;
      setTimeout(()=>scheduleRender({soft:true}), 48);
    }
  }
  if(v==='inbox' && S.inboxId) mountWorkspace(S.inboxId, $('#ipane'));
  if(S.openId) mountWorkspace(S.openId, null);
  if(v==='settings') void refreshSabySyncAllPanel();
  fitInbox();
  requestAnimationFrame(()=>{
    if(v==='pipeline' && c){
      c.querySelectorAll('.kanban .col').forEach(col=>{
        const id=col.dataset.stage||'';
        if(id && colScroll[id]!=null) col.scrollTop=colScroll[id];
      });
    }
    fitInbox();
    requestAnimationFrame(fitInbox);
  });
}
function fitAvailBottom(root){
  const pad = 8;
  const viewH = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
  let bottom = Math.floor(viewH - pad);
  const bnav = root.querySelector('#bnav');
  if(bnav){
    const st = window.getComputedStyle(bnav);
    if(st.display !== 'none'){
      bottom = Math.min(bottom, Math.floor(bnav.getBoundingClientRect().top - 4));
    }
  }
  const content = root.querySelector('#content') || root.querySelector('.content');
  if(content){
    const cs = window.getComputedStyle(content);
    const padB = parseFloat(cs.paddingBottom) || 0;
    bottom = Math.min(bottom, Math.floor(content.getBoundingClientRect().bottom - padB - 2));
  }
  return bottom;
}
function fitChatBox(chat, availBottom){
  chat.style.setProperty('display', 'flex', 'important');
  chat.style.setProperty('flex-direction', 'column', 'important');
  chat.style.setProperty('min-height', '0', 'important');
  chat.style.setProperty('overflow', 'hidden', 'important');
  const msgs = chat.querySelector('.msgs');
  const box = chat.querySelector('.composer');
  if(msgs){
    msgs.style.setProperty('flex', '1 1 0%', 'important');
    msgs.style.setProperty('min-height', '0', 'important');
    msgs.style.setProperty('overflow-y', 'auto', 'important');
  }
  if(box){
    box.style.setProperty('flex', '0 0 auto', 'important');
    box.style.setProperty('position', 'relative', 'important');
    box.style.setProperty('z-index', '2', 'important');
  }
  const host = chat.closest('.ws') || chat.parentElement;
  const hostLimit = host ? Math.floor(host.getBoundingClientRect().bottom) : availBottom;
  const limit = Math.min(availBottom, hostLimit);
  const top = chat.getBoundingClientRect().top;
  let h = Math.max(160, Math.floor(limit - top));
  chat.style.setProperty('height', h + 'px', 'important');
  chat.style.setProperty('max-height', h + 'px', 'important');
  if(box){
    const over = Math.ceil(box.getBoundingClientRect().bottom - availBottom);
    if(over > 0){
      h = Math.max(160, h - over - 6);
      chat.style.setProperty('height', h + 'px', 'important');
      chat.style.setProperty('max-height', h + 'px', 'important');
    }
  }
}
function fitNarrow(){
  return window.matchMedia('(max-width: 760px)').matches;
}
function fitClearBox(el){
  if(!el || !el.style) return;
  ['height','max-height','min-height','top','bottom','display','flex-direction','overflow','overflow-y'].forEach(k=>el.style.removeProperty(k));
}
function fitChatFlex(chat){
  if(!chat) return;
  chat.style.setProperty('display', 'flex', 'important');
  chat.style.setProperty('flex-direction', 'column', 'important');
  chat.style.setProperty('min-height', '0', 'important');
  chat.style.setProperty('overflow', 'hidden', 'important');
  chat.style.removeProperty('height');
  chat.style.removeProperty('max-height');
  const msgs = chat.querySelector('.msgs');
  const box = chat.querySelector('.composer');
  if(msgs){
    msgs.style.setProperty('flex', '1 1 0%', 'important');
    msgs.style.setProperty('min-height', '0', 'important');
    msgs.style.setProperty('overflow-y', 'auto', 'important');
  }
  if(box){
    box.style.setProperty('flex', '0 0 auto', 'important');
    box.style.setProperty('position', 'relative', 'important');
    box.style.setProperty('z-index', '2', 'important');
  }
}
function fitInbox(){
  const root = crmRoot();
  if(!root) return;
  const topbar = document.querySelector('.topbar');
  const topVisible = !!(topbar && window.getComputedStyle(topbar).display !== 'none' && topbar.getBoundingClientRect().height > 8);
  const topH = topVisible ? Math.max(48, Math.ceil(topbar.getBoundingClientRect().bottom)) : 0;
  const availBottom = fitAvailBottom(root);
  const narrow = fitNarrow();
  const drawer = root.querySelector('.drawer.on');
  const inbox = root.querySelector('.inbox');

  // На телефоне в мессенджерах не режем высоту пикселями — CSS даёт полный экран.
  if(narrow && inbox){
    fitClearBox(inbox);
    const hasSel = inbox.classList.contains('has-sel');
    const list = inbox.querySelector('.ilist');
    const ipane = inbox.querySelector('.ipane');
    const ws = inbox.querySelector('.ipane .ws');
    const chat = inbox.querySelector('.ipane .chat');
    const pane = inbox.querySelector('.ipane .side-pane');
    if(list){
      if(hasSel) list.style.setProperty('display', 'none', 'important');
      else {
        list.style.setProperty('display', 'flex', 'important');
        list.style.setProperty('flex-direction', 'column', 'important');
        list.style.setProperty('height', '100%', 'important');
        list.style.setProperty('overflow', 'auto', 'important');
        list.style.removeProperty('max-height');
      }
    }
    if(ipane){
      if(hasSel){
        ipane.style.setProperty('display', 'flex', 'important');
        ipane.style.setProperty('flex-direction', 'column', 'important');
        ipane.style.setProperty('height', '100%', 'important');
        ipane.style.setProperty('min-height', '0', 'important');
        ipane.style.setProperty('overflow', 'hidden', 'important');
      }else{
        ipane.style.setProperty('display', 'none', 'important');
      }
    }
    if(ws){
      fitClearBox(ws);
      ws.style.setProperty('flex', '1 1 0%', 'important');
      ws.style.setProperty('min-height', '0', 'important');
      ws.style.setProperty('overflow', 'hidden', 'important');
      ws.style.setProperty('height', '100%', 'important');
    }
    if(chat) fitChatFlex(chat);
    if(pane){
      pane.style.removeProperty('height');
      pane.style.removeProperty('max-height');
      pane.style.setProperty('overflow-y', 'auto', 'important');
      pane.style.setProperty('min-height', '0', 'important');
    }
    return;
  }

  if(drawer){
    drawer.style.setProperty('top', topH+'px', 'important');
    drawer.style.setProperty('bottom', '0', 'important');
    drawer.style.setProperty('max-height', Math.max(240, availBottom - topH)+'px', 'important');
    drawer.style.setProperty('height', Math.max(240, availBottom - topH)+'px', 'important');
    const ws = drawer.querySelector('.ws');
    if(ws){
      const head = drawer.querySelector('.dhead');
      const headH = head ? Math.ceil(head.getBoundingClientRect().height) : 0;
      const wh = Math.max(180, Math.floor(availBottom - topH - headH));
      ws.style.setProperty('height', wh+'px', 'important');
      ws.style.setProperty('max-height', wh+'px', 'important');
      ws.style.setProperty('min-height', '0', 'important');
    }
  }
  if(inbox){
    const top = Math.ceil(inbox.getBoundingClientRect().top);
    const h = Math.max(220, Math.floor(availBottom - top));
    inbox.style.setProperty('height', h + 'px', 'important');
    inbox.style.setProperty('max-height', h + 'px', 'important');
    inbox.style.setProperty('overflow', 'hidden', 'important');
    const list = inbox.querySelector('.ilist');
    const ipane = inbox.querySelector('.ipane');
    if(ipane){
      ipane.style.setProperty('display', 'flex', 'important');
      ipane.style.setProperty('height', '100%', 'important');
      ipane.style.setProperty('min-height', '0', 'important');
      ipane.style.setProperty('overflow', 'hidden', 'important');
      if(list){
        list.style.removeProperty('display');
        list.style.removeProperty('height');
        list.style.removeProperty('max-height');
      }
    }
    const ws = inbox.querySelector('.ipane .ws');
    if(ws){
      const head = inbox.querySelector('.ipane .dhead');
      const headH = head ? Math.ceil(head.getBoundingClientRect().height) : 0;
      const paneTop = Math.ceil(ws.getBoundingClientRect().top);
      const wh = Math.max(180, Math.floor(availBottom - Math.max(paneTop, top + headH)));
      ws.style.setProperty('height', wh + 'px', 'important');
      ws.style.setProperty('max-height', wh + 'px', 'important');
      ws.style.setProperty('min-height', '0', 'important');
      ws.style.setProperty('overflow', 'hidden', 'important');
    }
  }
  root.querySelectorAll('.ipane .chat, .drawer.on .chat').forEach(chat => fitChatBox(chat, availBottom));
  root.querySelectorAll('.ipane .side-pane, .drawer.on .side-pane').forEach(pane => {
    const top = pane.getBoundingClientRect().top;
    const h = Math.max(160, Math.floor(availBottom - top));
    pane.style.setProperty('max-height', h+'px', 'important');
    pane.style.setProperty('height', h+'px', 'important');
    pane.style.setProperty('overflow-y', 'auto', 'important');
  });
  root.querySelectorAll('.kanban .col').forEach(c=>{
    c.style.removeProperty('max-height');
    c.style.removeProperty('height');
  });
}
if(!window.__deskFitInbox){
  window.__deskFitInbox = true;
  window.addEventListener('resize', function(){ if(window.__deskCrmMount) fitInbox(); });
  if(window.visualViewport){
    window.visualViewport.addEventListener('resize', function(){ if(window.__deskCrmMount) fitInbox(); });
  }
}
function renderTop(){
  $('#title').textContent = (navItems().find(n=>n.id===S.view)||{}).n||'';
  $('#clock').textContent = fmtT(now())+(S.settings.clockOffset?` (+${S.settings.clockOffset} дн.)`:'');
}
function renderSide(){
  const unread = S.leads.filter(l=>l.unread && dealVisible(l)).length;
  const tasksDue = S.leads.reduce((s,l)=>s+(dealVisible(l)&&(l.tasks||[]).filter(t=>!t.done&&t.due<=now()+3600000).length),0);
  const hand = S.leads.filter(l=>dealVisible(l)&&(l.handoff||l.stage==='ticket') && !['won','lost'].includes(l.stage) && (l.tasks||[]).some(t=>!t.done)).length;
  const ren = renewalRows().filter(r=>r.days<=30).length;
  $('#nav').innerHTML = navItems().map(n=>{
    let cnt='';
    if(n.id==='inbox'&&unread) cnt=`<span class="cnt hot">${unread}</span>`;
    if(n.id==='tasks'&&tasksDue) cnt=`<span class="cnt">${tasksDue}</span>`;
    if(n.id==='pipeline'&&hand) cnt=`<span class="cnt hot" title="Ждут человека: эскалации и тикеты">${hand}</span>`;
    if(n.id==='renewals'&&ren) cnt=`<span class="cnt">${ren}</span>`;
    return `<a href="#${n.id}" class="${S.view===n.id?'on':''}"><span class="lbl">${n.n}</span>${cnt}</a>`;
  }).join('');
  renderBnav(unread, tasksDue);
  const ai = S.platform ? ['#22c55e','Ответы подключены'] : LOCAL ? ['#9ca3af','Ответы по правилам'] : S.aiState==='on'||S.sample ? ['#22c55e','Ответы подключены'] : S.aiState==='pending' ? ['#eab308','Подключение…'] : ['#ef4444','Ответы по правилам'];
  const db = S.platform ? ['#22c55e','База платформы'] : LOCAL ? (S.db?['#22c55e','Только этот компьютер']:['#ef4444','Хранилище недоступно']) : S.db ? (S.readOnly?['#eab308','Только чтение']:['#22c55e','Данные сохраняются']) : ['#eab308','Без сохранения'];
  $('#sideFoot').innerHTML = `<div><a href="/" style="color:inherit;font-weight:600">← В офис</a></div><div style="margin-top:10px"><span class="dot" style="background:${ai[0]}"></span>${ai[1]}</div><div><span class="dot" style="background:${db[0]}"></span>${db[1]}</div><div><span class="dot" style="background:${S.settings.autopilot?'#22c55e':'#9ca3af'}"></span>Автоответ ${S.settings.autopilot?'включён':'выключен'}</div>${S.platform?'<div><a href="/desk/staff" style="color:inherit">Агенты</a></div>':''}<div class="crm-logout-wrap"><button type="button" class="btn sm ghost" id="crmLogoutBtn">Выйти из системы</button></div>`;
}
function renderBnav(unread, tasksDue){
  const el=byId('bnav'); if(!el) return;
  const items=[['pipeline','Воронка',0],['inbox','Чаты',unread],['tasks','Задачи',tasksDue],[navItems().some(n=>n.id==='clients')?'clients':'calls',navItems().some(n=>n.id==='clients')?'Клиенты':'Звонки',0]];
  el.innerHTML = items.map(([id,n,c])=>`<a href="#${id}" class="${S.view===id?'on':''}">${n}${c?`<span class="cnt">${c}</span>`:''}</a>`).join('') + `<a id="bnavMore" class="${items.some(x=>x[0]===S.view)?'':'on'}">Ещё</a>`;
}
function openSide(on){ crmRoot().querySelector('.side').classList.toggle('open',on); byId('sideOverlay').classList.toggle('on',on); }
document.addEventListener('click',e=>{
  if(e.target.closest('#menuBtn')||e.target.closest('#bnavMore')||e.target.closest('#chatMenuBtn')){ openSide(true); return; }
  if(e.target.closest('#crmLogoutBtn')){
    openSide(false);
    deskFetch('/api/v1/auth/logout',{method:'POST'}).catch(()=>{}).finally(()=>{ window.location.href='/login'; });
    return;
  }
  if(e.target.id==='sideOverlay'||e.target.closest('.side .nav a')){ openSide(false); }
  const mt=e.target.closest('[data-mtab]'); if(mt){ S.mtab=mt.dataset.mtab; if(S.mtab==='chat'||S.mtab==='group') S.talk=S.mtab; crmRoot().querySelectorAll('.ws').forEach(w=>{ w.classList.remove('mt-chat','mt-card','mt-group','talk-group'); w.classList.add('mt-'+S.mtab); if(S.talk==='group') w.classList.add('talk-group'); }); crmRoot().querySelectorAll('[data-mtab]').forEach(b=>b.classList.toggle('on',b.dataset.mtab===S.mtab)); crmRoot().querySelectorAll('[data-talk]').forEach(b=>b.classList.toggle('on',b.dataset.talk===S.talk)); const pane=crmRoot().querySelector(S.talk==='group'?'.ws .chat-group .msgs':'.ws .chat-direct .msgs'); if(pane && S.mtab!=='card') pane.scrollTop=pane.scrollHeight; if(S.mtab==='group'){ const leadId=S.openId||S.inboxId; if(leadId) refreshLeadGroup(leadId); } return; }
  const talkBtn=e.target.closest('[data-talk]'); if(talkBtn){ S.talk=talkBtn.dataset.talk==='group'?'group':'chat'; if(S.mtab!=='card') S.mtab=S.talk; crmRoot().querySelectorAll('.ws').forEach(w=>{ w.classList.toggle('talk-group', S.talk==='group'); w.classList.remove('mt-chat','mt-group'); w.classList.add('mt-'+(S.mtab==='card'?'card':S.talk)); }); crmRoot().querySelectorAll('[data-talk]').forEach(b=>b.classList.toggle('on',b.dataset.talk===S.talk)); crmRoot().querySelectorAll('[data-mtab]').forEach(b=>b.classList.toggle('on', b.dataset.mtab===(S.mtab==='card'?'card':S.talk))); const pane=crmRoot().querySelector(S.talk==='group'?'.ws .chat-group .msgs':'.ws .chat-direct .msgs'); if(pane) pane.scrollTop=pane.scrollHeight; if(S.talk==='group'){ const leadId=S.openId||S.inboxId; if(leadId) refreshLeadGroup(leadId); } return; }
  const cardBtn=e.target.closest('#cardPaneBtn'); if(cardBtn){ S.cardPane=!S.cardPane; try{ localStorage.setItem('crm_card_pane', S.cardPane?'1':'0'); }catch(err){} crmRoot().querySelectorAll('.ws').forEach(w=>w.classList.toggle('card-off', !S.cardPane)); cardBtn.textContent=S.cardPane?'Скрыть карточку':'Карточка'; fitInbox(); return; }
  if(e.target.closest('[data-inbox-back]')){ S.inboxId=null; render(); return; }
  const ft=e.target.closest('[data-ftoggle]'); if(ft){ OPEN_F[ft.dataset.ftoggle]=!OPEN_F[ft.dataset.ftoggle]; render(); return; }
});
const OPEN_F={};
function chBadge(ch){ return `<span class="ch ${ch}" title="${CH[ch].n}">${CH[ch].s}</span>`; }
function dirTag(l){ return l.direction?`<span class="tag dir-${(DIR_SHORT[l.direction]||'').toLowerCase()}">${esc(DIR_SHORT[l.direction]||l.direction)}</span>`:''; }
function leadDisplayCompany(l){
  // Только проверенная привязка или company, пересекающееся с именем сделки (не «Аббасова» под Жолобовой).
  const cIdx=clientIdxForLeadFast(l);
  if(cIdx>=0){
    const n=LOCALDATA.clients[cIdx]&&LOCALDATA.clients[cIdx].name;
    if(n && fnormClient(n)!==fnormClient(l.name||'')) return n;
  }
  if(l.company && l.name){
    const nb=fnormClient(l.name), cb=fnormClient(l.company);
    if(nb===cb) return '';
    const nd=nb.split(' ').filter(isDistinctToken);
    if(!nd.length || nd.some(t=>cb.includes(t)) || cb.split(' ').filter(isDistinctToken).some(t=>nb.includes(t))) return l.company;
    return '';
  }
  return l.company||'';
}
function leadTitle(l){
  const primary=l.name||l.handle||l.phone||'Без имени';
  const company=leadDisplayCompany(l);
  // Открытие всегда через сделку → та же карточка, что в «Клиенты».
  const nameHtml=`<span class="co-link" data-open-client="${esc(l.id)}" title="Открыть карточку клиента">${esc(primary)}</span>`;
  const co=(company && company!==primary)
    ?` <span class="muted" style="font-weight:400">· <span class="co-link" data-open-client="${esc(l.id)}" title="Открыть карточку клиента">${esc(company)}</span></span>`
    :'';
  return nameHtml+co;
}
function dealIdle(l){
  if(!l || l.stage!=='new' || l.takenAt) return false;
  if((l.messages||[]).some(m=>m && (m.from==='ai' || m.from==='manager'))) return false;
  const born = Number(l.createdAt)||0;
  return !!born && Date.now()-born >= 30*60*1000;
}
function takeDeal(id){
  const l=clone(S.leads.find(x=>x.id===id));
  if(!l || l.takenAt) return;
  const me=authManagerName();
  l.takenAt = Date.now();
  l.takenBy = me || (PLATFORM_AUTH && PLATFORM_AUTH.full_name) || 'Менеджер';
    if(me){
    const prev=l.owner;
    l.owner=me;
    (l.tasks||[]).forEach(t=>{
      if(t.done) return;
      if(prev && t.who===prev) t.who=me;
      if(/счёт/i.test(t.title||'') && (t.who===accountant() || t.who==='Бухгалтерия')) t.who=me;
    });
    addLog(l,'Взял сделку в работу · ответственный: '+me, l.takenBy);
  } else {
    addLog(l,'Взял сделку в работу', l.takenBy);
    toast('Вас нет в базе людей CRM — ответственного можно выбрать в карточке сделки');
  }
  saveLead(l);
}

function closedDeal(l){ return !!l && (l.stage==='won' || l.stage==='lost'); }
function pipeStages(){
  const showClosed = F.p_closed==='1' || F.p_flag==='closed' || !!String(F.p_q||'').trim();
  return showClosed ? STAGES : STAGES.filter(s=>s.id!=='won' && s.id!=='lost');
}
function viewPipeline(){
  const banner = !S.leads.length ? `<div class="banner info">Воронка пуста. Нажмите <b>«Новая сделка»</b>.</div>` : '';
  const list = S.leads.filter(l=>leadPass(l,'p_'));
  const closedN = S.leads.filter(l=>dealVisible(l) && closedDeal(l)).length;
  const bar = fbar([['q','q','Имя, компания, телефон, ИНН, задача…'],['s','dir','Все направления',dirOpts()],['s','owner','Все ответственные',ownerOpts()],['s','ch','Все каналы',chOpts()],['s','period','За всё время',PERIODS.slice(1)],['s','flag','Все сделки',FLAG_OPTS]],'p_');
  const innQ = queryInn(F.p_q||'');
  const innHit = innQ && !S.leads.some(l=>innDigits(l.inn)===innQ) ? innWhere(innQ) : '';
  const picked = selectedDealIds();
  const selBar = `<div class="selbar ${picked.length?'on':''}">
      <span class="small">${picked.length?('Выбрано: <b>'+picked.length+'</b>'):'Отметьте сделки галочкой'}</span>
      <span class="selbar-actions">
        <button class="btn sm" type="button" id="selAllVisible" ${list.length?'':'disabled'}>Выбрать видимые</button>
        <button class="btn sm" type="button" id="selClear" ${picked.length?'':'disabled'}>Снять</button>
        <button class="btn sm" type="button" id="selDelete" style="color:var(--bad)" ${picked.length?'':'disabled'}>Удалить${picked.length?(' ('+picked.length+')'):''}</button>
        <button class="btn sm ${F.p_closed==='1'?'pri':''}" type="button" id="pipeClosedBtn">${F.p_closed==='1'?'Скрыть закрытые':'Закрытые'+(closedN?' · '+closedN:'')}</button>
      </span>
    </div>`;
  const filt = bar.replace(/(<div class="fbar[^"]*">)/, '$1<button class="btn pri" id="newDealBtn" type="button">Новая сделка</button>') + innHit + selBar + (list.length!==S.leads.length?`<div class="small muted" style="margin:-4px 0 10px">Показано ${list.length} из ${S.leads.length}</div>`:'');
  const stages = pipeStages();
  return banner + filt + `<div class="kanban">${stages.map(s=>{
    const ls = list.filter(l=>l.stage===s.id).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
    const shown = ls.slice(0, pipeColLimit(s.id));
    const more = ls.length - shown.length;
    const sum = ls.reduce((a,l)=>a+(Number(l.budget)||estTotal(l.docs)||0),0);
    return `<div class="col" data-stage="${s.id}">
      <div class="colh">${esc(s.name)} <span class="n">${ls.length}</span><span class="sum">${sum?money(sum):''}</span></div>
      <div class="cards">${shown.map(cardHtml).join('')}${pipeMoreHtml(s.id, more, !!(PIPE_MORE[s.id]))}</div></div>`;
  }).join('')}</div>`;
}
function clientIdxForLeadFast(l){
  // ИНН — главный ключ, если он есть в базе. Иначе название, ФИО и компания, даже когда телефон другой.
  if(!l) return -1;
  const innLead=innDigits(l.inn);
  if(innLead && CLIENT_BY_INN.has(innLead)) return CLIENT_BY_INN.get(innLead);
  if(l.clientIdx>=0 && LOCALDATA.clients[l.clientIdx] && clientLinkOk(l, l.clientIdx)) return l.clientIdx;
  const phoneHits=[];
  for(const p of leadPhones(l)){
    (CLIENT_BY_PHONE.get(p)||[]).forEach(i=>{ if(!phoneHits.includes(i)) phoneHits.push(i); });
  }
  const phoneOk=phoneHits.filter(i=>clientLinkOk(l, i));
  if(phoneOk.length===1) return phoneOk[0];
  if(phoneOk.length>1) return pickRichest(phoneOk);
  const q=leadSearchParts(l);
  const keys=[q.name, q.company, q.blob].map(fnormClient).filter(Boolean);
  for(const key of keys){
    const compact=key.replace(/\s+/g,'');
    const hit=CLIENT_BY_NAME.has(key)?CLIENT_BY_NAME.get(key):(compact.length>=6 && CLIENT_BY_NAME.has(compact)?CLIENT_BY_NAME.get(compact):-1);
    if(hit>=0 && clientLinkOk(l, hit)) return hit;
  }
  for(const t of (q.distinct||[])){
    if(!CLIENT_BY_NAME.has(t)) continue;
    const hit=CLIENT_BY_NAME.get(t);
    if(clientLinkOk(l, hit)) return hit;
  }
  return -1;
}
function clientIdxForLead(l){ return clientIdxForLeadFast(l); }
function cardHtml(l){
  const lm = lastMsg(l);
  const openT = (l.tasks||[]).filter(t=>!t.done).sort((a,b)=>a.due-b.due)[0];
  const cIdx=clientIdxForLeadFast(l);
  const company=leadDisplayCompany(l)||'';
  const on=!!(S.selected&&S.selected[l.id]);
  return `<div class="card ${on?'selected':''}" draggable="true" data-id="${l.id}">
    <div class="r1">
      <label class="card-check" title="Выбрать" onclick="event.stopPropagation()"><input type="checkbox" data-sel="${l.id}" ${on?'checked':''}></label>
      ${chBadge(l.channel)}<span class="nm">${esc(l.name||l.handle||l.phone||'Без имени')}</span>${l.unread?'<span class="unread"></span>':''}
      <button class="btn sm ghost card-del" type="button" data-del-deal="${l.id}" title="Удалить сделку" onclick="event.stopPropagation()">×</button>
    </div>
    ${company?`<div class="co muted">${esc(company)}</div>`:''}
    <div class="tx">${esc(l.task||l.aiSummary||(lm&&lm.text)||'')}</div>
    <div class="r3">${dirTag(l)}${l.takenAt?'<span class="tag ok">в работе</span>':''}${dealIdle(l)?'<span class="tag hand">без действий 30 мин</span>':''}${(l.skipInvoice||l.onContract)?'<span class="tag ok" title="Без счёта">договор</span>':''}${cIdx>=0?'<span class="tag ok">в базе</span>':''}${S.busy[l.id]?'<span class="tag busy">пишет…</span>':''}${l.handoff?'<span class="tag hand">ждёт руководителя</span>':''}${l.budget?`<span class="tag">${money(l.budget)}</span>`:''}${l.flags&&l.flags.notTarget?'<span class="tag">нецелевой</span>':''}${l.stageDue?`<span class="tag ${l.stageDue<now()?'hand':''}" title="Срок этапа">${fmtD(l.stageDue)}</span>`:''}${openT?`<span class="tag" title="${esc(openT.title)}">${fmtD(openT.due)}</span>`:''}</div>
    ${l.stage==='new' && !l.takenAt ? `<button class="btn sm" data-take="${l.id}" type="button" style="margin-top:6px">Взять в работу</button>` : ''}
    <div class="score" title="Скоринг ${l.score||0}/100"><i style="width:${l.score||0}%"></i></div>
  </div>`;
}
function localInnTips(q){
  const parsed=innDigits(q);
  const digits=parsed || String(q||'').replace(/\D/g,'');
  if(digits.length<3 || !Array.isArray(LOCALDATA.clients)) return [];
  const out=[]; const seen=new Set();
  for(let i=0;i<LOCALDATA.clients.length && out.length<8;i++){
    const c=LOCALDATA.clients[i];
    const inn=innDigits(c.inn);
    if(!inn.startsWith(digits) || seen.has(inn)) continue;
    seen.add(inn);
    out.push({inn, name:c.name||('ИНН '+inn), kind_label:inn.length===12?'ИП / физлицо':'Компания', address:c.address||'', source:'saby', idx:i});
  }
  return out;
}
function renderInnTips(box, items, onPick){
  if(!box) return;
  box._innItems=items||[];
  box._innOnPick=typeof onPick==='function'?onPick:null;
  if(!items.length){ box.innerHTML=''; box.classList.remove('on'); return; }
  box.classList.add('on');
  box.innerHTML=items.map((it,i)=>`<button type="button" class="inn-tip" data-tip="${i}"><b>${esc(it.name||'')}</b><span class="small muted">ИНН ${esc(it.inn||'')}${it.kind_label?' · '+esc(it.kind_label):''}</span></button>`).join('');
}
function pickInnTip(box, idx){
  const items=box&&box._innItems||[];
  const it=items[+idx];
  if(!it || typeof box._innOnPick!=='function') return;
  box._innOnPick(it);
}
function bindInnSuggest(innInput, companyInput, tipsBox, opts){
  if(!innInput || !tipsBox) return;
  let timer=null, seq=0, picking=false;
  if(!tipsBox._innBound){
    tipsBox._innBound=true;
    tipsBox.addEventListener('pointerdown', (e)=>{
      const btn=e.target.closest('[data-tip]');
      if(!btn || !tipsBox.contains(btn)) return;
      e.preventDefault();
      e.stopPropagation();
      picking=true;
      pickInnTip(tipsBox, btn.dataset.tip);
      setTimeout(()=>{ picking=false; }, 0);
    });
  }
  const applyPick=(it)=>{
    if(!it) return;
    innInput.value=String(it.inn||'').replace(/\D/g,'');
    if(companyInput && it.name) companyInput.value=it.name;
    renderInnTips(tipsBox, [], null);
    if(it.inn && (it.inn.length===10||it.inn.length===12)) void applyParty(it.inn);
    if(opts&&typeof opts.onPick==='function') opts.onPick(it);
  };
  const applyParty=async (inn)=>{
    const auth=platformAuth();
    inn=innDigits(inn);
    if(!auth || !inn) return;
    try{
      const r=await deskFetch('/api/v1/desk/party/by-inn',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth.access_token,'X-Org-Id':auth.org_id},body:JSON.stringify({inn})});
      if(!r.ok) return;
      const p=await r.json();
      if(!p || !p.found || !p.name) return;
      if(companyInput && (!companyInput.value.trim() || opts&&opts.forceCompany)) companyInput.value=p.name;
      if(opts&&typeof opts.onParty==='function') opts.onParty(p);
    }catch(e){}
  };
  const runSuggest=()=>{
    const raw=innInput.value;
    const parsed=parseInnKpp(raw);
    const digits=String(raw||'').replace(/\D/g,'');
    if(parsed.inn && digits!==parsed.inn) innInput.value=parsed.inn;
    else if(digits!==raw.replace(/\s/g,'')) innInput.value=digits;
    const q=innDigits(innInput.value) || innInput.value.replace(/\D/g,'');
    const local=localInnTips(q);
    renderInnTips(tipsBox, local, applyPick);
    if(innDigits(q)) void applyParty(innDigits(q));
    if(q.length<3) return;
    const auth=platformAuth();
    if(!auth) return;
    const my=++seq;
    clearTimeout(timer);
    timer=setTimeout(async ()=>{
      try{
        const r=await deskFetch('/api/v1/desk/party/suggest?q='+encodeURIComponent(q)+'&limit=8',{headers:{Authorization:'Bearer '+auth.access_token,'X-Org-Id':auth.org_id}});
        if(my!==seq || !r.ok) return;
        const data=await r.json();
        const remote=Array.isArray(data.items)?data.items:[];
        const merged=[]; const seen=new Set(local.map(x=>x.inn));
        local.forEach(x=>merged.push(x));
        remote.forEach(x=>{ const inn=String(x.inn||'').replace(/\D/g,''); if(!inn||seen.has(inn)) return; seen.add(inn); merged.push({inn, name:x.name||'', kind_label:x.kind_label||'', address:x.address||'', source:x.source||'dadata'}); });
        if(innInput.value.replace(/\D/g,'')!==q) return;
        renderInnTips(tipsBox, merged.slice(0,8), applyPick);
      }catch(e){}
    }, 220);
  };
  innInput.addEventListener('input', runSuggest);
  innInput.addEventListener('blur', ()=> setTimeout(()=>{
    if(picking) return;
    if(tipsBox.contains(document.activeElement)) return;
    renderInnTips(tipsBox, [], null);
  }, 180));
}
function clientOnContract(c){
  if(!c) return false;
  if(c.onContract===true) return true;
  if(c.onContract===false) return false;
  return /^(да|есть|true|1|yes)\b/i.test(String(c.supportContract||'').trim());
}
function applyTopicToLead(l, topicId, companyHint){
  const t=topicById(topicId);
  l.topic=t.id; l.topicLabel=t.n; l.task=l.task||t.n;
  if(t.dir) l.direction=t.dir;
  l.engTitle=fillTopicTitle(t.titleTpl, {name:companyHint||l.company||l.name, inn:l.inn});
  if(!l.clientAnswers || typeof l.clientAnswers!=='object') l.clientAnswers={};
  if(!Array.isArray(l.mgrChecklist) || !l.mgrChecklist.length){
    l.mgrChecklist=askDefs(t).map(d=>({text:d.q, done:!!((l.clientAnswers||{})[d.id]||'').trim()}));
  }
  return t;
}
function dealCreateModal(){
  const topicOpts=DEAL_TOPICS.map(t=>`<option value="${t.id}">${esc(t.n)}</option>`).join('');
  openModal(`<h2>Новая сделка</h2>
  <div class="grid2">
    <div class="fld"><label>Имя</label><input id="dName" placeholder="Контакт"></div>
    <div class="fld"><label>ИНН</label><div class="inn-wrap"><input id="dInn" inputmode="numeric" autocomplete="off" placeholder="10 или 12 цифр"><div id="dInnTips" class="inn-tips"></div></div></div>
    <div class="fld"><label>Компания / ИП</label><input id="dCompany" placeholder="Подставится по ИНН"></div>
    <div class="fld"><label>Телефон</label><input id="dPhone" placeholder="+7…"></div>
    <div class="fld"><label>Канал</label><select id="dCh">${Object.keys(CH).map(k=>`<option value="${k}"${k==='max'?' selected':''}>${esc(CH[k].n)}</option>`).join('')}</select></div>
    <div class="fld"><label>Тема</label><select id="dTopic">${topicOpts}</select></div>
    <div class="fld"><label>Направление</label><select id="dDir"><option value="">— по теме / вручную —</option>${DIRS.map(d=>`<option>${esc(d)}</option>`).join('')}</select></div>
  </div>
  <div id="dEq"></div>
  <div id="dAsk" class="box" style="margin-top:10px"></div>
  <div class="mrow"><button class="btn" id="mNo" type="button">Отмена</button><button class="btn pri" id="mGo" type="button">Создать</button></div>`);
  $('#mNo').onclick=closeModal;
  bindInnSuggest($('#dInn'), $('#dCompany'), $('#dInnTips'), {forceCompany:true});
  const paintAsk=()=>{
    const topicId=$('#dTopic').value;
    $('#dAsk').innerHTML=clientAskFormHtml(topicId,{});
    const t=topicById(topicId);
    if(t.dir && !$('#dDir').value) $('#dDir').value=t.dir;
  };
  $('#dTopic').onchange=()=>{
    const t=topicById($('#dTopic').value);
    if(t.dir) $('#dDir').value=t.dir;
    paintAsk();
  };
  $('#dDir').onchange=()=>{
    const next=topicForDirection($('#dTopic').value, $('#dDir').value);
    if(next!==$('#dTopic').value) $('#dTopic').value=next;
    paintAsk();
  };
  paintAsk();
  let eqClient=null;
  const paintEq=()=>{
    const inn=innDigits($('#dInn').value||'');
    let c=null;
    if(inn && CLIENT_BY_INN.has(inn)) c=LOCALDATA.clients[CLIENT_BY_INN.get(inn)];
    eqClient=c;
    const box=$('#dEq');
    if(box) box.innerHTML=equipmentSelectHtml(equipmentChoices(c), '', 'dEqSel');
  };
  $('#dInn').addEventListener('change', paintEq);
  $('#dInn').addEventListener('input', paintEq);
  $('#mGo').onclick=()=>{
    const name=$('#dName').value.trim(), company=$('#dCompany').value.trim(), phone=$('#dPhone').value.trim();
    const inn=innDigits($('#dInn').value);
    if(!name && !company && !phone && !inn){ toast('Укажите имя, компанию, телефон или ИНН'); return; }
    const dirPick=$('#dDir').value;
    const topicId=topicForDirection($('#dTopic').value, dirPick);
    if(!topicId){ toast('Выберите тему сделки'); return; }
    if(topicId!==$('#dTopic').value){ $('#dTopic').value=topicId; $('#dAsk').innerHTML=clientAskFormHtml(topicId,{}); }
    if(!requireClientAnswers('#dAsk', topicId)) return;
    const ch=CH[$('#dCh').value] ? $('#dCh').value : 'site';
    const l=newLead(ch,{name:name||company||'Новая сделка', company, phone});
    if(inn) l.inn=inn;
    l.unread=false; l.autopilot=!!S.settings.autopilot;
    l.clientAnswers=readClientAnswers('#dAsk', topicId);
    const t=applyTopicToLead(l, topicId, company||name);
    const dir=dirPick || t.dir; if(dir) l.direction=dir;
    const me=authManagerName();
    if(me) l.owner=me;
    else if(dir && rule('r_route')) l.owner=pickMgr(l);
    if(LOCAL && inn) attachClient(l);
    const cIdx=l.clientIdx;
    if(cIdx>=0 && LOCALDATA.clients[cIdx]){
      l.onContract=clientOnContract(LOCALDATA.clients[cIdx]);
      l.skipInvoice=l.onContract;
    }
    const eq=equipmentChoices(eqClient|| (cIdx>=0?LOCALDATA.clients[cIdx]:null)).find(e=>e.id===((($('#dEqSel')||{}).value)||''))||null;
    if(eq){ l.equipmentId=eq.id; l.equipmentLabel=equipmentLabel(eq); }
    addMsg(l,'system',`Сделка создана · тема «${t.n}»${l.equipmentLabel?' · '+l.equipmentLabel:''}${l.onContract?' · на договоре (без счёта)':''}`);
    addLog(l,'Сделка создана вручную · '+t.n,'Менеджер');
    closeModal(); saveLead(l); openLead(l.id);
    void maybeCreateEngJobFromLead(l);
    if(inn) lookupParty(l);
  };
}
function crmEventRoot(e){
  const root = crmRoot();
  if(!root || !(e.target instanceof Element) || !root.contains(e.target)) return null;
  return root;
}
function bindKanban(){
  const root=crmRoot();
  if(!root) return;
  // Один раз на document: #desk-crm-root пересоздаётся при уходе из CRM и обратно.
  if(!bindKanban._delegated){
    bindKanban._delegated=true;
    document.addEventListener('click',e=>{
      const root=crmEventRoot(e);
      if(!root) return;
      const more=e.target.closest('[data-pipe-more]');
      if(more && root.contains(more)){
        e.preventDefault();
        const sid=more.getAttribute('data-pipe-more');
        if(!sid) return;
        if(more.hasAttribute('data-pipe-reset')) delete PIPE_MORE[sid];
        else PIPE_MORE[sid]=(PIPE_MORE[sid]|0)+PIPE_COL_STEP;
        scheduleRender({full:true});
        return;
      }
      const create=e.target.closest('#newDealBtn');
      if(create && root.contains(create)){ e.preventDefault(); dealCreateModal(); return; }
      const closedBtn=e.target.closest('#pipeClosedBtn');
      if(closedBtn && root.contains(closedBtn)){ e.preventDefault(); setF('p_closed', F.p_closed==='1'?'':'1'); render(); return; }
      const take=e.target.closest('[data-take]');
      if(take && root.contains(take)){ e.preventDefault(); e.stopPropagation(); takeDeal(take.dataset.take); return; }
      const del=e.target.closest('[data-del-deal]');
      if(del && root.contains(del)){ e.preventDefault(); e.stopPropagation(); confirmDeleteDeals([del.dataset.delDeal]); return; }
      const card=e.target.closest('.kanban .card[data-id]');
      if(card && root.contains(card)){
        if(e.target.closest('[data-take], [data-sel], .card-check, [data-del-deal], .pipe-more, button, a, input, label')) return;
        if(bindKanban._dragged){ bindKanban._dragged=false; return; }
        openLead(card.dataset.id);
      }
    });
    document.addEventListener('pointerdown',e=>{
      const root=crmEventRoot(e);
      if(!root) return;
      const card=e.target.closest && e.target.closest('.kanban .card[data-id]');
      if(!card || !root.contains(card) || e.button){ bindKanban._press=null; return; }
      if(e.target.closest('button, a, input, label, [data-take], [data-del-deal]')){ bindKanban._press=null; return; }
      bindKanban._press={x:e.clientX,y:e.clientY,drag:false};
      bindKanban._dragged=false;
    });
    document.addEventListener('pointermove',e=>{
      const p=bindKanban._press;
      if(!p) return;
      if(Math.hypot(e.clientX-p.x, e.clientY-p.y)>8) p.drag=true;
    });
    document.addEventListener('change',e=>{
      const root=crmEventRoot(e);
      if(!root) return;
      const box=e.target.closest('[data-sel]');
      if(!box || !root.contains(box)) return;
      e.stopPropagation();
      setDealSelected(box.dataset.sel, box.checked);
      const card=box.closest('.card');
      if(card){
        const on=!!(S.selected&&S.selected[card.dataset.id]);
        card.classList.toggle('selected', on);
      }
      const n=selectedDealIds().length;
      const bar=root.querySelector('.selbar');
      if(bar){
        bar.classList.toggle('on', n>0);
        const label=bar.querySelector(':scope > .small');
        if(label) label.innerHTML=n?('Выбрано: <b>'+n+'</b>'):'Отметьте сделки галочкой';
        const delBtn=root.querySelector('#selDelete');
        const clr=root.querySelector('#selClear');
        if(delBtn){ delBtn.disabled=!n; delBtn.textContent=n?('Удалить ('+n+')'):'Удалить'; }
        if(clr) clr.disabled=!n;
      }
    });
    document.addEventListener('dragstart',e=>{
      const root=crmEventRoot(e);
      if(!root) return;
      const card=e.target.closest('.kanban .card[data-id]');
      if(!card || !root.contains(card)) return;
      if(e.target.closest('[data-sel], .card-check, [data-del-deal]')){ e.preventDefault(); return; }
      const p=bindKanban._press;
      if(!p || !p.drag){ e.preventDefault(); return; }
      bindKanban._dragged=true;
      e.dataTransfer.setData('text/plain', card.dataset.id);
    });
    document.addEventListener('dragend',()=>{ setTimeout(()=>{ bindKanban._dragged=false; },0); });
    document.addEventListener('click',e=>{
      const root=crmEventRoot(e);
      if(!root) return;
      if(e.target.closest('#selAllVisible') && root.contains(e.target)){
        root.querySelectorAll('.kanban .card[data-id]').forEach(card=>{
          setDealSelected(card.dataset.id, true);
          card.classList.add('selected');
          const box=card.querySelector('[data-sel]'); if(box) box.checked=true;
        });
        const n=selectedDealIds().length;
        const bar=root.querySelector('.selbar');
        if(bar){
          bar.classList.add('on');
          const label=bar.querySelector(':scope > .small');
          if(label) label.innerHTML='Выбрано: <b>'+n+'</b>';
          const delBtn=root.querySelector('#selDelete');
          const clr=root.querySelector('#selClear');
          if(delBtn){ delBtn.disabled=!n; delBtn.textContent='Удалить ('+n+')'; }
          if(clr) clr.disabled=!n;
        }
        return;
      }
      if(e.target.closest('#selClear') && root.contains(e.target)){
        clearDealSelection();
        root.querySelectorAll('.kanban .card[data-id]').forEach(card=>{
          card.classList.remove('selected');
          const box=card.querySelector('[data-sel]'); if(box) box.checked=false;
        });
        const bar=root.querySelector('.selbar');
        if(bar){
          bar.classList.remove('on');
          const label=bar.querySelector(':scope > .small');
          if(label) label.textContent='Отметьте сделки галочкой';
          const delBtn=root.querySelector('#selDelete');
          const clr=root.querySelector('#selClear');
          if(delBtn){ delBtn.disabled=true; delBtn.textContent='Удалить'; }
          if(clr) clr.disabled=true;
        }
        return;
      }
      if(e.target.closest('#selDelete') && root.contains(e.target)){
        confirmDeleteDeals(selectedDealIds());
      }
    });
  }
  root.querySelectorAll('.kanban .col').forEach(col=>{
    if(col.dataset.boundDrop) return;
    col.dataset.boundDrop='1';
    col.addEventListener('dragover',e=>{e.preventDefault();col.classList.add('over');});
    col.addEventListener('dragleave',()=>col.classList.remove('over'));
    col.addEventListener('drop',async e=>{
      e.preventDefault(); col.classList.remove('over');
      const id=e.dataTransfer.getData('text/plain');
      const l0=S.leads.find(x=>x.id===id);
      if(!l0||l0.stage===col.dataset.stage) return;
      const l=clone(l0);
      const moved=await managerMoveStage(l, col.dataset.stage);
      if(moved) saveLead(l,{full:true});
      else render();
    });
  });
}

/* ---------- workspace (lead card) ---------- */
function openPendingLead(){
  const id = window.__deskCrmPendingLead || '';
  if(!id || S.openId===id) return;
  if(!S.leads.some(l=>l.id===id)) return;
  openLead(id);
}
window.__deskCrmOpenLead = function(id){
  window.__deskCrmPendingLead = id || '';
  if(S.leads && S.leads.length) openPendingLead();
};
function openLead(id){
  const l=S.leads.find(x=>x.id===id);
  if(l && !dealVisible(l)){ toast('Сделка закреплена за другим менеджером'); return; }
  S.openId=id; S.mtab='chat'; S.talk='chat';
  // Не saveLead при открытии: на старом API любой save ретранслировал ответ в MAX.
  if(l&&l.unread){ l.unread=false; render(); }
  $('#overlay').classList.add('on'); $('#drawer').classList.add('on'); mountWorkspace(id,null);
}
function closeDrawer(){ S.openId=null; const o=$('#overlay'), d=$('#drawer'); if(o) o.classList.remove('on'); if(d){ d.classList.remove('on'); d.innerHTML=''; } }
function bindStaticChrome(){
  if(!bindStaticChrome.global){
    bindStaticChrome.global=true;
    // Capture: работает даже после remount CRM и если клик «пробил» overlay на воронку.
    document.addEventListener('pointerdown', function(e){
      const root=crmRoot();
      if(!root) return;
      const t=e.target;
      if(!(t instanceof Element)) return;
      if(t.closest('#toast') || t.closest('#photoView')) return;
      const modal=root.querySelector('#modal.on');
      if(modal){
        if(!t.closest('#mbox')) closeModal();
        return;
      }
      const drawer=root.querySelector('#drawer.on');
      if(!drawer) return;
      if(drawer.contains(t)) return;
      closeDrawer();
      const hit=document.elementFromPoint(e.clientX, e.clientY);
      const card=hit && hit.closest && hit.closest('.kanban .card[data-id]');
      if(card && !(hit.closest('button, a, input, label, [data-take], [data-del-deal]'))) openLead(card.dataset.id);
    }, true);
    document.addEventListener('keydown',e=>{
      if(e.key!=='Escape') return;
      const photo=document.getElementById('photoView');
      if(photo&&photo.classList.contains('on')){ closePhoto(); return; }
      const root=crmRoot();
      if(root && root.querySelector('#modal.on')) closeModal();
      else closeDrawer();
    });
  }
  const simLead=$('#simLeadBtn'), simCall=$('#simCallBtn'), ff=$('#ffBtn');
  if(simLead) simLead.onclick=leadModal;
  if(simCall) simCall.onclick=callSimModal;
  if(ff) ff.onclick=async()=>{const d=Number($('#ffSel').value)||1;S.settings.clockOffset=(Number(S.settings.clockOffset)||0)+d;saveSettings();await runTimers(true);};
}

const draftsTyped = {};
const draftsGroup = {};
const groupCache = {};
function groupPhones(c){
  const out=[];
  const add=raw=>String(raw||'').split(/[,;\n]/).map(s=>s.trim()).filter(s=>s.replace(/\D/g,'').length>=10).forEach(s=>{ if(!out.includes(s)) out.push(s); });
  if(c){ add(c.phone); (c.contacts||[]).forEach(p=>add(p&&p.phone)); }
  return out;
}
function groupMsgHtml(m){
  if(!m) return '';
  const mine=m.from==='manager';
  const who=m.who||(mine?'Менеджер':'Участник');
  return `<div class="m ${mine?'manager':'client'}">${esc(m.text||'')}${mediaHtml(m)}<div class="meta">${esc(who)} · ${fmtT(m.ts)}</div></div>`;
}
const groupRefreshAt = {};
async function refreshLeadGroup(leadId){
  const auth=platformAuth();
  if(!auth || !leadId) return;
  if(groupRefreshAt[leadId] && Date.now()-groupRefreshAt[leadId]<2000) return;
  groupRefreshAt[leadId]=Date.now();
  try{
    const r=await deskFetch('/api/v1/desk/crm/leads/'+encodeURIComponent(leadId)+'/group',{headers:platformHeaders(auth)});
    const data=await r.json().catch(()=>({}));
    if(!r.ok) return;
    groupCache[leadId]={group:data.group||null, messages:data.messages||[]};
    const lead=S.leads.find(x=>x.id===leadId);
    if(lead) lead.baobabGroup=data.group||null;
    const host=S.openId===leadId?$('#drawer'):(S.inboxId===leadId?$('#ipane'):null);
    if(host && (S.talk==='group' || S.mtab==='group')) mountWorkspace(leadId, host.id==='drawer'?null:host);
  }catch(e){}
}
function openGroupModal(leadId){
  const l=S.leads.find(x=>x.id===leadId);
  if(!l) return;
  if(l.baobabGroup && l.baobabGroup.chatId){
    S.talk='group'; S.mtab='group';
    const host=S.openId===leadId?$('#drawer'):$('#ipane');
    mountWorkspace(leadId, host && host.id==='ipane'?host:null);
    refreshLeadGroup(leadId);
    return;
  }
  const linked=clientIdxForLead(l);
  const people=team().filter(m=>m && m.active!==false);
  const via=outboundVia(l) || (CH[l.channel] && ['max','tg','wa'].includes(l.channel)?l.channel:'max');
  const title=(l.company||l.name||'Группа').slice(0,100);
  openModal(`<h2>Создать группу</h2>
    <p class="small muted">Группа создаётся в Баобабе. Сотрудники — из раздела «Люди», клиенты — из базы CRM. Нужен телефон.</p>
    <div class="fld"><label>Название</label><input id="grpTitle" value="${esc(title)}" maxlength="100"></div>
    <div class="fld"><label>Мессенджер</label><select id="grpCh">${['max','tg','wa'].map(k=>`<option value="${k}" ${k===via?'selected':''}>${esc(CH[k].n)}</option>`).join('')}</select></div>
    <div class="fld"><label>Сотрудники</label><div class="grp-pick" id="grpPeople">${people.map(m=>{
      const phone=String(m.phone||'').trim();
      return `<label class="grp-row"><input type="checkbox" data-grp-emp="${esc(m.id||'')}" ${phone?'':'disabled'}> <span>${esc(m.name||'')}${phone?' · '+esc(phone):' · нет телефона в «Людях»'}</span></label>`;
    }).join('')||'<div class="small muted">В разделе «Люди» пока никого нет.</div>'}</div></div>
    <div class="fld"><label>Клиенты</label><input id="grpClientQ" placeholder="Найти клиента по названию, ИНН или телефону"></div>
    <div class="grp-pick" id="grpClients"></div>
    <div class="mrow"><button class="btn" id="grpNo" type="button">Отмена</button><button class="btn pri" id="grpGo" type="button">Создать группу</button></div>`);
  const box=$('#mbox'); if(box){ box.style.width='min(560px,96vw)'; box.style.maxWidth='560px'; }
  const paintClients=()=>{
    const q=fnorm($('#grpClientQ').value||'');
    const digits=String($('#grpClientQ').value||'').replace(/\D/g,'');
    const rows=[];
    (LOCALDATA.clients||[]).forEach((c,i)=>{
      if(!c) return;
      const phones=groupPhones(c);
      if(!phones.length) return;
      const hay=fnorm((c.name||'')+' '+(c.inn||'')+' '+phones.join(' '));
      if(q && !hay.includes(q) && !(digits.length>=4 && phones.join('').replace(/\D/g,'').includes(digits))) return;
      rows.push({c,i,phones});
    });
    rows.sort((a,b)=> (a.i===linked?-1:0) - (b.i===linked?-1:0));
    const show=rows.slice(0,40);
    $('#grpClients').innerHTML=show.length?show.map(({c,i,phones})=>`<label class="grp-row"><input type="checkbox" data-grp-cli="${i}" ${i===linked?'checked':''}> <span>${esc(c.name||'Клиент')} · ${esc(phones[0])}</span></label>`).join(''):'<div class="small muted">Клиентов с телефоном не нашлось. Добавьте телефон в карточку клиента.</div>';
  };
  paintClients();
  $('#grpClientQ').oninput=paintClients;
  $('#grpNo').onclick=closeModal;
  $('#grpGo').onclick=async()=>{
    const employees=[...document.querySelectorAll('#grpPeople [data-grp-emp]:checked')].map(x=>x.getAttribute('data-grp-emp')).filter(Boolean);
    const clients=[...document.querySelectorAll('#grpClients [data-grp-cli]:checked')].map(x=>{
      const i=Number(x.getAttribute('data-grp-cli'));
      const c=LOCALDATA.clients[i]||{};
      const phones=groupPhones(c);
      return {index:i, name:c.name||'', inn:c.inn||'', phone:phones[0]||''};
    });
    if(!employees.length && !clients.length){ toast('Выберите сотрудников или клиентов'); return; }
    const btn=$('#grpGo'); btn.disabled=true; btn.textContent='Создаём…';
    try{
      if(!S.leads.find(x=>x.id===leadId)) return;
      saveLeadData(l);
      const saved=await afterLeadSaved(leadId);
      if(saved===false){ toast('Сначала сохраните сделку'); btn.disabled=false; btn.textContent='Создать группу'; return; }
      const auth=platformAuth();
      if(!auth){ toast('Нет сессии CRM'); btn.disabled=false; btn.textContent='Создать группу'; return; }
      const r=await deskFetch('/api/v1/desk/crm/leads/'+encodeURIComponent(leadId)+'/group',{
        method:'POST', headers:platformHeaders(auth),
        body:JSON.stringify({title:$('#grpTitle').value.trim(), channel:$('#grpCh').value, employees, clients}),
      });
      const data=await r.json().catch(()=>({}));
      if(!r.ok){ toast(typeof data.detail==='string'&&data.detail?data.detail:'Не удалось создать группу'); btn.disabled=false; btn.textContent='Создать группу'; return; }
      l.baobabGroup=data.group||null;
      groupCache[leadId]={group:data.group||null, messages:data.messages||[]};
      closeModal();
      S.talk='group'; S.mtab='group';
      toast(data.group && data.group.missing && data.group.missing.length ? 'Группа создана, не все участники добавились' : 'Группа создана');
      const host=S.openId===leadId?$('#drawer'):$('#ipane');
      mountWorkspace(leadId, host && host.id==='ipane'?host:null);
    }catch(e){
      toast('Не удалось создать группу');
      btn.disabled=false; btn.textContent='Создать группу';
    }
  };
}
function mountWorkspace(id, container){
  const l=S.leads.find(x=>x.id===id); const host = container || $('#drawer');
  if(!l){ host.innerHTML='<div class="empty">Лид не найден</div>'; return; }
  // Тихая привязка / перепривязка, если старый clientIdx чужой (Аббасова под Жолобовой и т.п.).
  if(LOCAL && LOCALDATA.clients.length){
    if(l.clientIdx>=0 && !clientLinkOk(l, l.clientIdx)) attachClient(l,{force:true, quiet:true});
    else if(!(l.clientIdx>=0 && LOCALDATA.clients[l.clientIdx])) attachClient(l,{force:false, quiet:true});
  }
  if(engJobsOf(l).length) refreshEngJobLive(l);
  let leadDirty=false;
  (l.tasks||[]).forEach(t=>{
    if(t.done) return;
    if(/Выставить счёт в 1С/.test(t.title||'')){ t.title='Выставить счёт в СБИС'; leadDirty=true; }
    if(/Подготовить договор и ТЗ, выставить счёт на предоплату \(1С\)/.test(t.title||'')){ t.title='Подготовить договор и ТЗ, выставить счёт на предоплату'; leadDirty=true; }
    if(/счёт/i.test(t.title||'') && (t.who===accountant() || t.who==='Бухгалтерия') && (l.owner||authManagerName())){ t.who=l.owner||authManagerName(); leadDirty=true; }
  });
  const parsedInn=parseInnKpp(l.inn);
  if(parsedInn.inn && String(l.inn||'').replace(/\D/g,'')!==parsedInn.inn){
    l.inn=parsedInn.inn;
    if(parsedInn.kpp) l.kpp=l.kpp||parsedInn.kpp;
    leadDirty=true;
  }
  if(leadDirty) saveLeadData(l);
  ensureParty(l);
  const prevMsgs = host.querySelector(S.talk==='group'?'.chat-group .msgs':'.chat-direct .msgs') || host.querySelector('.msgs');
  const prevScroll = prevMsgs ? prevMsgs.scrollTop : 0;
  const atBottom = !prevMsgs || (prevMsgs.scrollHeight-prevMsgs.scrollTop-prevMsgs.clientHeight<60);
  const ta = host.querySelector('#cmpText'); if(ta) draftsTyped[id]=ta.value;
  const gta = host.querySelector('#grpText'); if(gta) draftsGroup[id]=gta.value;
  const focused = document.activeElement && host.contains(document.activeElement) ? document.activeElement.id : null;
  const sidePrev = host.querySelector('.side-pane'); const sideScroll = sidePrev?sidePrev.scrollTop:0;
  const busy = S.busy[id];
  const head = `<div class="dhead">
    <div class="dhead-main">
      ${container?'<button class="btn sm mob-only" data-inbox-back aria-label="Назад">←</button>':''}${chBadge(l.channel)}<h2>${leadTitle(l)}</h2>
    ${busy?'<span class="tag busy">пишет…</span>':''}
      ${l.takenAt?`<span class="tag ok desk-hide-mob" title="${esc(l.takenBy||'Менеджер')}">В работе</span>`:`<button class="btn sm pri" id="takeBtn" type="button">Взять</button>`}
      <button class="btn sm mob-only" id="chatMenuBtn" type="button" aria-label="Меню">☰</button>
      <div class="mtabs"><button class="btn sm ${S.mtab==='chat'?'on':''}" data-mtab="chat">Чат</button><button class="btn sm ${S.mtab==='group'?'on':''}" data-mtab="group">Группа</button><button class="btn sm ${S.mtab==='card'?'on':''}" data-mtab="card">Карточка${(l.tasks||[]).some(t=>!t.done)?' · '+(l.tasks||[]).filter(t=>!t.done).length:''}</button></div>
    </div>
    <div class="dhead-tools">
      ${dirTag(l)}
      <label class="small" style="display:flex;align-items:center;gap:6px">Этап <select id="stageSel" class="btn sm" title="Передвинуть сделку по воронке">${STAGES.map(s=>`<option value="${s.id}" ${s.id===l.stage?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
    <label class="small" style="display:flex;align-items:center;gap:6px" title="Включён — ответ уходит клиенту сам. Выключен — готовится черновик.">Автоответ <span class="sw"><input type="checkbox" id="apTgl" ${l.autopilot?'checked':''}><span></span></span></label>
      <button class="btn sm" id="callBtn">Позвонить</button>
      <button class="btn sm" id="groupCreateBtn" type="button">${l.baobabGroup&&l.baobabGroup.chatId?'Открыть группу':'Создать группу'}</button>
      <button class="btn sm desk-hide-mob" id="cardPaneBtn" type="button" title="Показать или скрыть правую карточку">${S.cardPane?'Скрыть карточку':'Карточка'}</button>
    ${container?'':'<button class="btn sm ghost" id="closeBtn" title="Свернуть окно, сделка останется на воронке">Свернуть</button>'}
    </div>
  </div>`;
  const msgs = (l.messages||[]).map(m=>msgHtml(l,m)).join('') || '<div class="empty">Сообщений пока нет</div>';
  const roleSel = '';
  const bbOpts = (S.bbProviders||[]).filter(p=>p.available!==false);
  const bbSel = bbOpts.length ? `<select id="bbProv" class="btn sm desk-hide-mob" title="Агент bb на этом компьютере">${bbOpts.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select><button class="btn sm desk-hide-mob" id="bbBtn" ${busy?'disabled':''}>Поручить bb</button>` : '';
  const writeCh = outboundVia(l);
  const outCh = writeCh ? (CH[writeCh]||{}).n : ((CH[l.channel]||{}).n||'канал');
  const chPick = `<div class="out-pick" title="${l.phone?esc('Телефон '+l.phone):''}">
      <span class="small muted">Куда</span>
      ${WRITE_CHS.map(k=>`<button type="button" class="out-ch ${k} ${writeCh===k?'on':''}" data-out-ch="${k}" title="${esc(CH[k].n)}">${esc(CH[k].s)}</button>`).join('')}
      <span class="doc-acts"><button type="button" class="btn sm" id="makeInvoice">Сформировать счёт</button><button type="button" class="btn sm" id="makeProposal">Сформировать КП</button></span>
    </div>`;
  const groupState = groupCache[id] || {};
  const groupInfo = groupState.group || l.baobabGroup || null;
  const groupMsgs = (groupState.messages||[]).map(groupMsgHtml).join('') || (groupInfo?'<div class="empty">В группе пока нет сообщений</div>':'<div class="empty">Группы ещё нет.<br><span class="small">Создайте группу и добавьте сотрудников из «Людей» и клиентов из базы.</span></div>');
  const groupWho = groupInfo && (groupInfo.members||[]).length ? (groupInfo.members||[]).map(m=>m.name).filter(Boolean).join(', ') : '';
  const chat = `<div class="chat">
    <div class="talk-tabs"><button type="button" class="btn sm ${S.talk!=='group'?'on':''}" data-talk="chat">Чат</button><button type="button" class="btn sm ${S.talk==='group'?'on':''}" data-talk="group">Группа</button><button type="button" class="btn sm" id="groupCreateBtnDesk">${groupInfo?'Открыть группу':'Создать группу'}</button></div>
    <div class="chat-direct"><div class="msgs">${msgs}</div>
    <div class="composer">
      ${chPick}
      ${l.draft?`<div class="draft"><b>Черновик ИИ:</b> можно поправить текст до отправки${l.pendingName?`\n${esc(l.pendingName)}`:''}<textarea id="draftEdit">${esc(l.draft)}</textarea><div class="row"><button class="btn sm pri" id="sendDraft">Отправить</button><button class="btn sm" id="editDraft">В редактор</button><button class="btn sm ghost" id="dropDraft">Удалить</button></div></div>`:''}
      <div class="composer-line"><textarea id="cmpText" placeholder="${S.role==='client'?'Напишите как клиент…':(writeCh?'Сообщение в '+outCh+'…':'Укажите телефон клиента в карточке')}" ${(!writeCh && S.role!=='client')?'disabled':''}></textarea><button class="btn sm pri" id="sendBtn" ${(!writeCh && S.role!=='client')?'disabled':''}>➤</button></div>
      <div class="row composer-tools">${roleSel}<button class="btn sm desk-hide-mob" id="aiDraftBtn" ${busy||(!writeCh && S.role!=='client')?'disabled':''}>Черновик</button>${bbSel}<span class="small muted desk-hide-mob">${writeCh?esc((CH[writeCh]||{}).n||''):'Нужен телефон'}</span></div>
    </div></div>
    <div class="chat-group"><div class="group-head small">${groupInfo?esc(groupInfo.title||'Группа')+(groupWho?' · '+esc(groupWho):''):'Группа'}</div><div class="msgs">${groupMsgs}</div>
    <div class="composer">
      <div class="composer-line"><textarea id="grpText" placeholder="${groupInfo?'Сообщение в группу…':'Сначала создайте группу'}" ${groupInfo?'':'disabled'}></textarea><button class="btn sm pri" id="grpSend" ${groupInfo?'':'disabled'}>➤</button></div>
    </div></div>
  </div>`;
  const fld = (k,full,ph)=>`<div class="fld ${full?'full':''}"><label>${FIELD_N[k]}</label><input data-f="${k}" value="${esc(k==='budget'?(l.budget||''):l[k])}" placeholder="${ph||''}"></div>`;
  const dirSel = `<div class="fld"><label>${FIELD_N.direction}</label><select data-f="direction"><option value="">— не выбрано —</option>${DIRS.map(d=>`<option ${l.direction===d?'selected':''}>${esc(d)}</option>`).join('')}</select></div>`;
  const tasks = (l.tasks||[]).slice().sort((a,b)=>(a.done-b.done)||(a.due-b.due));
  const priced = l.docs ? l.docs.items.filter(i=>!i.price).length : 0;
  const docs = l.docs ? `<div class="box"><h3>Подбор решения и смета <span class="tag">черновик</span><span class="act">${LOCALDATA.catalog.length?`<button class="btn sm" data-cat-pick="${l.id}">Из каталога</button> `:''}</span></h3>
      <div class="tz">${esc(l.docs.tz)}</div>
      <table class="est" style="margin-top:8px"><colgroup><col class="est-name"><col class="est-unit"><col class="est-qty"><col class="est-price"><col class="est-sum"></colgroup><tr><th>Позиция</th><th>Ед.</th><th class="num">Кол-во</th><th class="num">Цена</th><th class="num">Сумма</th></tr>
      ${l.docs.items.map((it,i)=>`<tr><td><input data-est="${i}" data-k="name" value="${esc(it.name)}"></td><td>${esc(it.unit)}${it.fromCatalog?' <span class="tag ok" title="Цена из каталога Saby">кат.</span>':''}</td><td class="num"><input data-est="${i}" data-k="qty" value="${it.qty}" inputmode="decimal"></td><td class="num"><input data-est="${i}" data-k="price" value="${it.price||''}" placeholder="0" title="Цена из прайса" inputmode="decimal"></td><td class="num">${it.price?money(it.qty*it.price):'—'}</td></tr>`).join('')}
      <tr><td colspan="4"><b>Итого</b>${priced?` <span class="small muted">(${priced} поз. без цены)</span>`:''}</td><td class="num"><b>${money(estTotal(l.docs))}</b></td></tr></table>
      ${l.docs.note?`<div class="small muted" style="margin-top:6px">${esc(l.docs.note)}</div>`:''}</div>` : '';
  const sabyCard = l.sabyInvoice && (l.sabyInvoice.link || l.sabyInvoice.number)
    ? `<div class="small" style="margin:6px 0">№ ${esc(l.sabyInvoice.number||'—')} от ${esc(l.sabyInvoice.date||'')}${l.sabyInvoice.sum?' · '+esc(l.sabyInvoice.sum)+' ₽':''}${l.sabyInvoice.link?` · <a href="${esc(l.sabyInvoice.link)}" target="_blank" rel="noopener">открыть в СБИС</a>`:''}</div>`
    : '';
  const sabyBox = `<div class="box"><h3>Счёт в СБИС</h3>
    <div class="small muted" style="margin-bottom:8px">Позиции из сметы уходят исходящим счётом в СБИС: Документы → Счета. Клиенту по ЭДО сам не отправляется.</div>
    ${sabyCard}
    ${l.sabyInvoice && l.sabyInvoice.paid ? `<div class="small">Счёт оплачен в СБИС${l.sabyInvoice.state?' · '+esc(l.sabyInvoice.state):''}</div>` : (l.sabyInvoice?`<div class="small muted">Оплата подтянется, когда в СБИС у этого счёта состояние с оплатой. Сверка идёт по номеру счёта и ИНН.</div>`:'')}
    ${l.sabyRealization ? `<div class="small" style="margin:6px 0">Реализация № ${esc(l.sabyRealization.number||'—')} от ${esc(l.sabyRealization.date||'')}${l.sabyRealization.sum?' · '+esc(l.sabyRealization.sum)+' ₽':''}${l.sabyRealization.state?' · '+esc(l.sabyRealization.state):''}${l.sabyRealization.note?'<br>'+esc(l.sabyRealization.note):''}${l.sabyRealization.link?` · <a href="${esc(l.sabyRealization.link)}" target="_blank" rel="noopener">открыть в СБИС</a>`:''}</div>` : ''}
    <div class="row" style="gap:6px;flex-wrap:wrap">
      <button class="btn sm pri" type="button" id="sabyInvBtn">${l.sabyInvoice?'Ещё счёт в СБИС':'Создать в СБИС'}</button>
      <button class="btn sm" type="button" id="sabyPayCheck">Проверить оплату</button>
      ${l.sabyInvoice && l.sabyInvoice.paid?'':`<button class="btn sm" type="button" id="sabyPayMark">Оплата пришла</button>`}
    </div>
  </div>`;
  const svc = (l.ofdUntil||l.fnUntil||l.licUntil) ? `<div class="box"><h3>Сервис и продления</h3><div class="small" style="line-height:1.7">${l.licUntil?`Лицензии СБИС до <b>${fmtDY(l.licUntil)}</b> (через ${Math.round((l.licUntil-now())/DAY)} дн.)<br>`:''}${l.ofdUntil?`Ключ ОФД до <b>${fmtDY(l.ofdUntil)}</b> (через ${Math.round((l.ofdUntil-now())/DAY)} дн.)<br>`:''}${l.fnUntil?`ФН до <b>${fmtDY(l.fnUntil)}</b> (через ${Math.round((l.fnUntil-now())/DAY)} дн.)`:''}<div class="muted">Напоминание клиенту за 30 дней и задача на счёт.</div></div></div>` : '';
  const cIdx = clientIdxForLead(l);
  const cc = cIdx>=0 ? LOCALDATA.clients[cIdx] : null;
  const clientBox = cc
    ? `<div class="box"><h3>Клиент в базе <span class="act"><button class="btn sm" type="button" data-open-client="${esc(l.id)}">Открыть карточку</button></span></h3>
      <div class="small" style="line-height:1.7">
        <b class="co-link" data-open-client="${esc(l.id)}" title="Открыть карточку клиента">${esc(cc.name)}</b>${cc.inn?' · ИНН '+esc(cc.inn):''}${cc.kpp?' · КПП '+esc(cc.kpp):''}<br>
        ${cc.director?`Руководитель: ${esc(cc.director)}${cc.directorPos?' ('+esc(cc.directorPos)+')':''}<br>`:''}
        ${clientContactsHtml(cc)}
        ${cc.email && !(cc.contacts||[]).some(p=>p.email)?`Email: ${mailClip(cc.email)}<br>`:''}
        ${cc.address?`Адрес: ${esc(cc.address)}<br>`:''}${cc.responsible?`Ответственный: ${esc(cc.responsible)}<br>`:''}
        ${clientOnContract(cc)?'<span class="tag ok">на договоре</span><br>':''}
        <span class="muted">Та же карточка, что в разделе «Клиенты»: наряды, счета, контакты.</span>
      </div></div>`
    : `<div class="box"><h3>Клиент в базе <span class="act"><button class="btn sm" type="button" data-open-client="${esc(l.id)}">Найти в базе</button></span></h3><div class="small muted" style="line-height:1.6">Пока не привязан по телефону/ИНН/названию.${l.company||l.name||l.inn?`<br>Сделка: ${esc([l.company,l.name,l.inn?'ИНН '+l.inn:''].filter(Boolean).join(' · '))}`:''}<br>Нажмите «Найти в базе» или укажите ИНН в полях сделки.</div></div>`;
  const askRows=askDefs(topicById(l.topic));
  const clientAnsBox=askRows.length?`<div class="box"><h3>Ответы клиента</h3><p class="small muted" style="margin:0 0 6px">Используются при задаче инженеру.</p>${
    askRows.map(d=>`<div class="fld" style="margin-top:6px"><label>${esc(d.q)}</label><input type="text" data-lead-ask="${esc(d.id)}" value="${esc((l.clientAnswers||{})[d.id]||'')}"></div>`).join('')
  }</div>`:'';
  const checklist = Array.isArray(l.mgrChecklist)?l.mgrChecklist:[];
  const checklistBox = checklist.length ? `<div class="box"><h3>Чек-лист менеджеру${l.topicLabel?' · '+esc(l.topicLabel):''}</h3>
    ${checklist.map((item,i)=>`<label class="small" style="display:flex;gap:8px;align-items:flex-start;margin:6px 0"><input type="checkbox" data-mgr-check="${i}" ${item.done?'checked':''}><span>${esc(item.text||'')}</span></label>`).join('')}
  </div>` : '';
  const branches = cc ? ensureClientBranches(cc.branches) : [];
  const branchSel = branches.length ? `<div class="fld full"><label>Филиал / точка</label><select id="branchSel"><option value="">— не выбран —</option>${branchOptsHtml(branches, l.branchId)}</select></div>` : '';
  const prevDeals = cc ? previousDealsForClient(cc, cIdx).filter(x=>x.id!==l.id).slice(0,5) : [];
  const prevBox = prevDeals.length ? `<div class="box"><h3>Другие сделки клиента</h3><div class="small">${prevDeals.map(p=>`<div style="margin:4px 0;cursor:pointer" data-open="${p.id}">${esc(STAGE[p.stage]?STAGE[p.stage].name:p.stage)} · ${esc(p.topicLabel||p.task||'Сделка')} · ${fmtD(p.updatedAt||p.createdAt)}</div>`).join('')}</div></div>` : '';
  const engJobs = engJobsOf(l);
  const engLinks = engJobs.map(j=>{
    const live=ENG_JOB_LIVE[j.id]||{};
    const st=live.status?`<span class="tag">${esc(ENG_STATUS[live.status]||live.status)}</span>`:'';
    const who=live.assignee?` · ${esc(live.assignee)}`:(live.status?' · не назначен':'');
    return `<a class="btn sm" href="${esc(engJobHref(j.id))}">${esc(j.title||'Задача инженера')}</a>${st}<span class="small muted">${who}</span>`;
  }).join('');
  const devTasks = Array.isArray(l.devTasks)?l.devTasks.filter(j=>j&&j.id):[];
  const devLinks = devTasks.map(j=>`<a class="btn sm" href="${esc(j.url||('/tasks?card='+encodeURIComponent(j.id)+'&department=development'))}">${esc(j.title||'Задача разработки')}</a>`).join('');
  const files = leadFiles(l);
  const filesBox = `<div class="box"><h3>Файлы сделки</h3>
    <div class="small muted" style="margin-bottom:8px">Файлы видит менеджер в карточке и отдел, куда уходит задача.</div>
    ${files.length?files.map(f=>`<div class="row" style="gap:6px;align-items:center;margin:4px 0"><a href="/api/v1/desk/crm/leads/${esc(l.id)}/files/${esc(f.id)}" target="_blank" rel="noreferrer">${esc(f.name)}</a><button class="btn sm ghost" type="button" data-lead-file-del="${esc(f.id)}">Убрать</button></div>`).join(''):'<div class="small muted">Файлов пока нет.</div>'}
    <div class="row" style="margin-top:8px"><input type="file" id="leadFileInp" multiple></div>
  </div>`;
  const engBox = isDevLead(l) ? `<div class="box"><h3>Отдел разработки</h3>
    <div class="small muted" style="margin-bottom:8px">${l.engTitle?esc(l.engTitle):'Задача в разработку создаётся из этой сделки'}</div>
    ${devLinks?`<div class="row" style="gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px">${devLinks}</div>`:''}
    <div class="row" style="gap:6px;flex-wrap:wrap">
      <button class="btn sm pri" type="button" id="engJobBtn">${devTasks.length?'Создать ещё задачу':'Создать задачу в разработку'}</button>
      <a class="btn sm" href="/tasks?department=development">Все задачи разработки</a>
    </div>
  </div>` : `<div class="box"><h3>Инженерный отдел</h3>
    <div class="small muted" style="margin-bottom:8px">${l.engTitle?esc(l.engTitle):'Задача инженеру создаётся из этой сделки'}${l.skipInvoice||l.onContract?' · без счёта (договор)':''}${l.equipmentLabel?' · '+esc(l.equipmentLabel):''}</div>
    ${engLinks?`<div class="row" style="gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px">${engLinks}</div>`:''}
    <div class="row" style="gap:6px;flex-wrap:wrap">
      <button class="btn sm pri" type="button" id="engJobBtn">${engJobs.length?'Создать ещё задачу':'Создать задачу инженеру'}</button>
      <a class="btn sm" href="${esc(engJobsListHref())}">Все задачи инженеров</a>
    </div>
  </div>`;
  const sideTab = S.sideTab==='client' || S.sideTab==='more' ? S.sideTab : 'work';
  const side = `<div class="side-pane">
    <div class="box mob-only-block"><h3>Действия</h3>
      <div class="fld"><label>Этап</label><select id="stageSelMob" class="btn sm" style="width:100%">${STAGES.map(s=>`<option value="${s.id}" ${s.id===l.stage?'selected':''}>${esc(s.name)}</option>`).join('')}</select></div>
      <label class="small" style="display:flex;align-items:center;gap:8px;margin:8px 0">Автоответ <span class="sw"><input type="checkbox" id="apTglMob" ${l.autopilot?'checked':''}><span></span></span></label>
      <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn sm" id="callBtnMob" type="button">Позвонить</button>${l.takenAt?`<span class="tag ok">В работе · ${esc(l.takenBy||'Менеджер')}</span>`:`<button class="btn sm pri" id="takeBtnMob" type="button">Взять в работу</button>`}</div>
    </div>
    <div class="side-tabs">
      <button type="button" class="btn sm ${sideTab==='work'?'on':''}" data-side-tab="work">Работа</button>
      <button type="button" class="btn sm ${sideTab==='client'?'on':''}" data-side-tab="client">Клиент</button>
      <button type="button" class="btn sm ${sideTab==='more'?'on':''}" data-side-tab="more">Ещё</button>
    </div>
    <div class="side-sec" data-side="work" ${sideTab==='work'?'':'hidden'}>
    <div class="box"><h3>Этап сделки</h3>
      <div class="fld"><select id="stageSelCard" class="btn sm" style="width:100%" title="Передвинуть сделку по воронке">${STAGES.map(s=>`<option value="${s.id}" ${s.id===l.stage?'selected':''}>${esc(s.name)}</option>`).join('')}</select></div>
      <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px">
        <button class="btn sm pri" type="button" id="dealWon">Закрыть успешно</button>
        <button class="btn sm" type="button" id="dealLost">Отказ</button>
      </div>
      <div class="small muted" style="margin-top:6px">Успех — клиент запущен. Отказ — без продажи. Оплата счёта сама переводит сделку на «Оплачено · внедрение».</div>
      ${l.lostReason?`<div class="small" style="margin-top:6px"><b>Причина отказа:</b> ${esc(l.lostReason)}</div>`:''}
    </div>
    ${sabyBox}
    ${filesBox}
    ${engBox}
    <div class="box"><h3>Запланированные события <span class="act"><button class="btn sm" id="addTaskBtn">Запланировать</button></span></h3>
      ${tasks.length?tasks.map(t=>`<div class="task ${t.done?'done':''}"><input type="checkbox" data-task="${t.id}" ${t.done?'checked':''} title="Сделано"><div style="flex:1"><div class="tt">${esc(t.title)}</div><div class="due ${!t.done&&t.due<now()?'late':''}">${fmtT(t.due)} · ${esc(t.who)}${t.auto?' · авто':''}</div></div></div>`).join(''):'<div class="small muted">Нет событий. Запланируйте звонок, встречу или напоминание — дата и время.</div>'}
    </div>
    ${clientAnsBox}
    ${checklistBox}
    ${svc}
    </div>
    <div class="side-sec" data-side="client" ${sideTab==='client'?'':'hidden'}>
    ${clientBox}
    ${prevBox}
    <div class="box"><h3>Поля сделки</h3><div class="grid2">
      ${fld('name')}${fld('company')}${fld('phone')}${fld('inn')}${dirSel}${fld('businessType')}${fld('points')}${fld('currentSystem')}${fld('task',true)}${fld('requirements',true)}${fld('city')}${fld('deadline')}${fld('budget',false,'₽')}${fld('decisionMaker')}
      <div class="fld"><label>Ответственный</label>${managerSelectHtml(l.owner||'', 'dealOwnerSel')}</div>
      <div class="fld"><label>Канал связи</label><select id="chSel">${Object.keys(CH).map(k=>`<option value="${k}" ${k===l.channel?'selected':''}>${esc(CH[k].n)}</option>`).join('')}</select></div>
      <div class="fld"><label>Диалог</label><input id="handleInp" value="${esc(l.handle||'')}" placeholder="подставится после первого сообщения"></div>
      ${branchSel}
      <div class="fld full"><label>Тема</label><select id="topicSel">${DEAL_TOPICS.map(t=>`<option value="${t.id}" ${t.id===l.topic?'selected':''}>${esc(t.n)}</option>`).join('')}</select></div>
      <label class="fld full small checkline"><input type="checkbox" id="skipInv" ${l.skipInvoice||l.onContract?'checked':''}><span>На договоре — без счёта</span></label>
    </div></div>
    ${partyBox(l)}
    </div>
    <div class="side-sec" data-side="more" ${sideTab==='more'?'':'hidden'}>
    <div class="box"><h3>Разбор <span class="act"><button class="btn sm" id="reAnalyze" ${busy?'disabled':''}>Обновить</button></span></h3>
      <div style="display:flex;gap:14px;align-items:center"><div><div class="big-score">${l.score||0}</div><div class="small muted">скоринг</div></div>
      <div style="flex:1"><div class="score" style="height:8px"><i style="width:${l.score||0}%"></i></div><div class="small muted" style="margin-top:4px">Квалификация заполнена на ${Math.round(completeness(l)*100)}%${l.owner?' · ответственный: '+esc(l.owner):''}${l.stageDue?` · срок этапа: ${fmtT(l.stageDue)}`:''}</div></div></div>
      <textarea id="aiSummaryEdit" class="ai-sum" rows="4" style="margin-top:8px;width:100%">${esc(l.aiSummary||'')}</textarea>
      <div class="small muted" style="margin-top:4px">Разбор можно поправить — агент запомнит верный вариант.</div>
      ${l.nextAction||l.nextDisagree?`<div class="small" style="margin-top:8px"><b>Следующий шаг:</b> ${esc(l.nextAction||'')}</div>
      <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px">
        <button class="btn sm ${l.nextActionState==='agreed'?'pri':''}" type="button" id="nextAgree">Согласен</button>
        <button class="btn sm ${l.nextActionState==='custom'||l.nextDisagree?'pri':''}" type="button" id="nextDisagree">Не согласен</button>
      </div>
      ${l.nextDisagree||l.nextActionState==='custom'?`<div class="fld" style="margin-top:6px"><label>Свой следующий шаг</label><textarea id="nextCustom" rows="3">${esc(l.nextActionState==='custom'?l.nextAction:'')}</textarea><button class="btn sm pri" type="button" id="nextCustomSave">Сохранить шаг</button></div>`:''}`:''}
      ${l.handoff?`<div class="small" style="margin-top:6px;color:var(--bad)"><b>Передан руководителю.</b> <button class="btn sm" id="takeBack">Вернуть ИИ</button></div>`:''}
    </div>
    ${docs}${(!l.docs && LOCALDATA.catalog.length)?`<div><button class="btn sm" data-cat-pick="${l.id}">Смета из каталога</button></div>`:''}
    ${(l.calls||[]).length?`<div class="box"><h3>Звонки</h3>${l.calls.slice().reverse().map(c=>`<div class="task"><div style="flex:1"><div class="tt">${c.missed?'Пропущенный':c.dir==='out'?'Исходящий':'Входящий'} · ${fmtT(c.ts)}${c.duration?' · '+Math.round(c.duration/60)+' мин':''}</div>${c.summary?`<div class="small muted">${esc(c.summary)}</div>`:''}</div></div>`).join('')}</div>`:''}
    <div class="box"><h3>История</h3><div class="log">${(l.log||[]).slice().reverse().map(x=>`<div>${fmtT(x.ts)} · <b>${x.who==='ai'?'Агент':x.who==='auto'?'Авто':esc(x.who)}</b> ${esc(x.text)}</div>`).join('')}</div></div>
    <div><button class="btn sm ghost" id="delLead" style="color:var(--bad)">Удалить лида</button></div>
    </div>
  </div>`;
  host.innerHTML = head + `<div class="ws mt-${S.mtab||'chat'}${S.talk==='group'?' talk-group':''}${S.cardPane?'':' card-off'}">${chat}${side}</div>`;
  if(container){ host.style.display='flex'; host.style.flexDirection='column'; }
  const mEl = host.querySelector(S.talk==='group'?'.chat-group .msgs':'.chat-direct .msgs');
  const pinMsgs = () => {
    if(!mEl) return;
    if(atBottom) mEl.scrollTop = mEl.scrollHeight;
    else mEl.scrollTop = prevScroll;
  };
  pinMsgs();
  host.querySelector('.side-pane').scrollTop=sideScroll;
  const t2=host.querySelector('#cmpText'); if(draftsTyped[id]) t2.value=draftsTyped[id];
  const g2=host.querySelector('#grpText'); if(g2 && draftsGroup[id]) g2.value=draftsGroup[id];
  if(focused){ const fe=host.querySelector('#'+focused); if(fe) fe.focus(); }
  bindWorkspace(host, id);
  fitInbox();
  requestAnimationFrame(() => { fitInbox(); pinMsgs(); requestAnimationFrame(() => { fitInbox(); pinMsgs(); }); });
}
function msgHtml(l,m){
  if(m.from==='system') return `<div class="m system">${esc(m.text)} · ${fmtT(m.ts)}</div>`;
  if(m.kind==='call') return `<div class="m callm"><b>${m.missed?'Пропущенный звонок':esc(m.summary||'Звонок')}</b>${m.missed?'':`<details><summary>Расшифровка разговора</summary><div style="margin-top:6px;font-size:12.5px">${esc(m.text)}</div></details>`}<div class="meta">${fmtT(m.ts)}</div></div>`;
  const mgrName=m.who||m.by||'Менеджер';
  const who = m.from==='client'? esc(l.name||'Клиент') : m.from==='ai' ? esc(m.who||'Сотрудник')+(m.src==='rules'?' · правила':m.src==='auto'?' · авто':'') : esc(mgrName)+(m.sent?' · отправлено':'');
  const file = m.file ? `<a class="doc" href="#" data-doc="${esc(m.file)}" data-docname="${esc(m.fileName||'document.pdf')}">${esc(m.fileName||'PDF')}</a>` : '';
  const stub = (m.files||[]).length && (/^Вложение:/.test(m.text||'') || m.text==='Фото' || m.text==='Файл' || m.text==='Голосовое');
  const body = stub ? '' : esc(m.text);
  return `<div class="m ${m.from}">${body}${mediaHtml(m)}${file}<div class="meta">${who} · ${fmtT(m.ts)}</div></div>`;
}
async function openDoc(path, name){
  const auth = platformAuth();
  if(!auth || !auth.access_token){ toast('Нет входа в платформу'); return; }
  const res = await deskFetch(''+path, {headers:{Authorization:'Bearer '+auth.access_token, 'X-Org-Id':auth.org_id}});
  if(!res.ok){ toast('Документ не открылся'); return; }
  const url = URL.createObjectURL(await res.blob());
  window.open(url);
}
function bindWorkspace(host,id){
  const q=s=>host.querySelector(s);
  const cur=()=>clone(S.leads.find(x=>x.id===id));
  host.querySelectorAll('[data-side-tab]').forEach(btn=>{
    btn.onclick=()=>{
      S.sideTab=btn.getAttribute('data-side-tab')||'work';
      mountWorkspace(id, host.id==='drawer'?null:host);
    };
  });
  q('#closeBtn') && q('#closeBtn').addEventListener('click',closeDrawer);
  q('#takeBtn') && q('#takeBtn').addEventListener('click',()=>takeDeal(id));
  q('#takeBtnMob') && q('#takeBtnMob').addEventListener('click',()=>takeDeal(id));
  const onStage=async e=>{
    const l=cur();
    const to=e.target.value;
    if((to==='invoice'||to==='proposal') && !l.topic && !(l.task||'').trim()){
      toast('Сначала укажите тему сделки (создайте сделку из клиента с темой)');
      e.target.value=l.stage;
      return;
    }
    if(to==='invoice' && (l.skipInvoice||l.onContract)){
      toast('Клиент на договоре — счёт не выставляем. Создайте задачу инженеру без счёта.');
    }
    const moved=await managerMoveStage(l, to);
    if(!moved){ e.target.value=l.stage; return; }
    saveLead(l,{full:true});
  };
  q('#stageSel') && q('#stageSel').addEventListener('change',onStage);
  q('#stageSelMob') && q('#stageSelMob').addEventListener('change',onStage);
  q('#stageSelCard') && q('#stageSelCard').addEventListener('change',onStage);
  q('#dealWon') && q('#dealWon').addEventListener('click',()=>finishDeal(id,'won'));
  q('#dealLost') && q('#dealLost').addEventListener('click',()=>finishDeal(id,'lost'));
  q('#sabyPayCheck') && q('#sabyPayCheck').addEventListener('click',()=>checkSabyPayment(id));
  q('#sabyPayMark') && q('#sabyPayMark').addEventListener('click',()=>markDealPaid(id));
  q('#chSel') && q('#chSel').addEventListener('change',e=>{
    const l=cur(); l.channel=e.target.value; addLog(l,'Канал связи: '+(CH[l.channel]?CH[l.channel].n:l.channel),'Менеджер'); saveLead(l);
  });
  host.querySelectorAll('[data-out-ch]').forEach(btn=>btn.addEventListener('click',()=>{
    const l=cur();
    const next=btn.getAttribute('data-out-ch');
    if(!next || !WRITE_CHS.includes(next)) return;
    const book=(l.replyHandles && typeof l.replyHandles==='object')?l.replyHandles:{};
    if(l.replyVia===next && l.channel===next && (!book[next] || l.handle===book[next])) return;
    l.replyVia=next;
    if(book[next]) l.handle=book[next];
    else if(String(l.handle||'').startsWith('bb:')){
      const owned=l.handleVia || (WRITE_CHS.includes(l.channel)?l.channel:'');
      if(owned && owned!==next){
        l.replyHandles=Object.assign({}, book, {[owned]:l.handle});
        l.handle=(l.sourceChannel==='base' && l.inn)?('base:'+String(l.inn).replace(/\D/g,'')):'';
      } else if(l.channel!==next){
        l.handle=(l.sourceChannel==='base' && l.inn)?('base:'+String(l.inn).replace(/\D/g,'')):'';
      }
    }
    l.handleVia=next;
    if(l.channel!==next){
      if(l.channel==='base'||l.channel==='site'||l.channel==='call') l.sourceChannel=l.sourceChannel||l.channel;
      l.channel=next;
    }
    addLog(l,'Ответ клиенту: '+(CH[next]?CH[next].n:next),'Менеджер');
    saveLead(l);
  }));
  q('#handleInp') && q('#handleInp').addEventListener('change',e=>{ const l=cur(); l.handle=e.target.value.trim(); saveLead(l); });
  q('#branchSel') && q('#branchSel').addEventListener('change',e=>{ const l=cur(); l.branchId=e.target.value; saveLead(l); });
  q('#skipInv') && q('#skipInv').addEventListener('change',e=>{
    const l=cur();
    const on=!!e.target.checked;
    l.skipInvoice=on; l.onContract=on;
    const cIdx=clientIdxForLeadFast(l);
    if(cIdx>=0 && LOCALDATA.clients[cIdx]){
      LOCALDATA.clients[cIdx].onContract=on;
      void persistClients();
    }
    saveLead(l);
  });
  q('#engJobBtn') && q('#engJobBtn').addEventListener('click',()=>void createEngJobFromLead(id));
  q('#leadFileInp') && q('#leadFileInp').addEventListener('change',e=>{ void uploadLeadFiles(id, e.target.files); e.target.value=''; });
  host.querySelectorAll('[data-lead-file-del]').forEach(btn=>btn.addEventListener('click',()=>void deleteLeadFile(id, btn.getAttribute('data-lead-file-del'))));
  q('#topicSel') && q('#topicSel').addEventListener('change',e=>{
    const l=cur();
    const next=topicForDirection(e.target.value, l.direction);
    applyTopicToLead(l, next, l.company||l.name);
    if(TOPIC[next] && TOPIC[next].dir) l.direction=TOPIC[next].dir;
    addLog(l,'Тема сделки: '+(l.topicLabel||next),'Менеджер');
    saveLead(l,{full:true});
  });
  q('#aiSummaryEdit') && q('#aiSummaryEdit').addEventListener('change',e=>{
    const l=cur();
    const next=(e.target.value||'').trim();
    rememberAiCorrection(l,'summary', l.aiSummary||'', next);
    l.aiSummary=next; l.aiSummaryLocked=true;
    saveLead(l);
  });
  q('#nextAgree') && q('#nextAgree').addEventListener('click',()=>{
    const l=cur();
    l.nextActionState='agreed'; l.nextDisagree=false;
    addLog(l,'Менеджер согласен со следующим шагом','Менеджер');
    saveLead(l,{full:true});
  });
  q('#nextDisagree') && q('#nextDisagree').addEventListener('click',()=>{
    const l=cur();
    l.nextDisagree=true;
    saveLead(l,{full:true});
  });
  q('#nextCustomSave') && q('#nextCustomSave').addEventListener('click',()=>{
    const l=cur();
    const next=((($('#nextCustom')||{}).value)||'').trim();
    if(!next){ toast('Напишите свой следующий шаг'); return; }
    rememberAiCorrection(l,'next', l.nextActionAi||l.nextAction||'', next);
    l.nextAction=next; l.nextActionState='custom'; l.nextDisagree=false;
    addLog(l,'Свой следующий шаг: '+next,'Менеджер');
    saveLead(l,{full:true});
  });
  q('#draftEdit') && q('#draftEdit').addEventListener('input',e=>{ const l=cur(); l.draft=e.target.value; });
  q('#sabyInvBtn') && q('#sabyInvBtn').addEventListener('click',()=>openSabyInvoice(id));
  host.querySelectorAll('[data-mgr-check]').forEach(el=>el.addEventListener('change',e=>{
    const l=cur();
    const i=+e.target.dataset.mgrCheck;
    if(!Array.isArray(l.mgrChecklist) || !l.mgrChecklist[i]) return;
    l.mgrChecklist[i].done=!!e.target.checked;
    saveLead(l);
  }));
  host.querySelectorAll('[data-lead-ask]').forEach(el=>el.addEventListener('change',e=>{
    const l=cur();
    if(!l.clientAnswers || typeof l.clientAnswers!=='object') l.clientAnswers={};
    const key=e.target.getAttribute('data-lead-ask')||'';
    if(!key) return;
    l.clientAnswers[key]=(e.target.value||'').trim();
    const defs=askDefs(topicById(l.topic));
    const idx=defs.findIndex(d=>d.id===key);
    if(idx>=0 && Array.isArray(l.mgrChecklist) && l.mgrChecklist[idx]){
      l.mgrChecklist[idx].done=!!l.clientAnswers[key];
    }
    saveLead(l);
  }));
  const onAp=e=>{const l=cur();l.autopilot=e.target.checked;if(l.autopilot)l.handoff=false;addLog(l,'Автопилот '+(l.autopilot?'включён':'выключен'),'Менеджер');saveLead(l);};
  q('#apTgl') && q('#apTgl').addEventListener('change',onAp);
  q('#apTglMob') && q('#apTglMob').addEventListener('change',onAp);
  q('#roleSel') && q('#roleSel').addEventListener('change',e=>{
    S.role=e.target.value;
    const ta=q('#cmpText');
    const lead=S.leads.find(x=>x.id===id);
    const ch=lead && CH[lead.channel] ? (lead.channel==='call'||lead.channel==='site'?'MAX':CH[lead.channel].n) : '';
    if(ta) ta.placeholder = S.role==='client' ? 'Напишите как клиент…' : ('Сообщение клиенту в '+ch+'…');
  });
  const send=()=>{
    if(sendLock[id]) return;
    const ta=q('#cmpText');const txt=ta.value.trim();if(!txt)return;
    sendLock[id]=true; ta.value=''; draftsTyped[id]='';
    const l=cur(); if(S.role==='client'){ addMsg(l,'client',txt); saveLead(l); runAgent(l.id,'Новое сообщение клиента'); sendLock[id]=false; }
    else {
      const via=outboundVia(l);
      if(!via){ toast('Укажите телефон клиента в карточке'); ta.value=txt; draftsTyped[id]=txt; sendLock[id]=false; return; }
      pinOutbound(l, via);
      const msg=addMsg(l,'manager',txt,{deliver:true, who:(PLATFORM_AUTH&&PLATFORM_AUTH.full_name)||l.takenBy||l.owner||'Менеджер'});
      l.unread=false;
      const lid=l.id;
      saveLead(l);
      // Ждём успешную запись сделки. Без неё в мессенджер ничего не шлём.
      afterLeadSaved(lid).then(ok=>{ if(ok) return sendLeadOutbound(lid, msg.id); }).finally(()=>{ sendLock[id]=false; });
    }};
  q('#sendBtn').addEventListener('click',send);
  const openGroup=()=>openGroupModal(id);
  q('#groupCreateBtn') && q('#groupCreateBtn').addEventListener('click',openGroup);
  q('#groupCreateBtnDesk') && q('#groupCreateBtnDesk').addEventListener('click',openGroup);
  const sendGroup=async()=>{
    if(sendLock[id+'g']) return;
    const ta=q('#grpText'); if(!ta || ta.disabled) return;
    const txt=ta.value.trim(); if(!txt) return;
    const auth=platformAuth();
    if(!auth){ toast('Нет сессии CRM'); return; }
    sendLock[id+'g']=true;
    ta.value=''; draftsGroup[id]='';
    try{
      const r=await deskFetch('/api/v1/desk/crm/leads/'+encodeURIComponent(id)+'/group/messages',{
        method:'POST', headers:platformHeaders(auth), body:JSON.stringify({text:txt}),
      });
      const data=await r.json().catch(()=>({}));
      if(!r.ok){ ta.value=txt; draftsGroup[id]=txt; toast(typeof data.detail==='string'&&data.detail?data.detail:'Не удалось отправить в группу'); return; }
      groupCache[id]={group:data.group||null, messages:data.messages||[]};
      const lead=S.leads.find(x=>x.id===id); if(lead) lead.baobabGroup=data.group||lead.baobabGroup;
      mountWorkspace(id, host.id==='drawer'?null:host);
    }catch(e){ ta.value=txt; draftsGroup[id]=txt; toast('Не удалось отправить в группу'); }
    finally{ sendLock[id+'g']=false; }
  };
  q('#grpSend') && q('#grpSend').addEventListener('click',sendGroup);
  q('#grpText') && q('#grpText').addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();sendGroup();}});
  q('#cmpText').addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();send();}});
  q('#aiDraftBtn').addEventListener('click',()=>runAgent(id,'Менеджер просит подготовить ответ клиенту',{draftOnly:true}));
  q('#bbBtn') && q('#bbBtn').addEventListener('click',()=>assignBb(id));
  q('#reAnalyze').addEventListener('click',()=>runAgent(id,'Повторный анализ диалога. Ответ клиенту не нужен — верни reply пустым.',{draftOnly:true, reanalyze:true}));
  host.querySelectorAll('a.doc').forEach(a=>a.addEventListener('click', e=>{ if(a.dataset.mediaLink) return; e.preventDefault(); openDoc(a.dataset.doc, a.dataset.docname); }));
  hydrateMedia(host);
  q('#sendDraft') && q('#sendDraft').addEventListener('click',()=>{
    if(sendLock[id]) return;
    const l=cur();
    const typed=((($('#draftEdit')||{}).value)||l.draft||'').trim();
    if(typed) l.draft=typed;
    const txt=(l.draft||'').trim();
    if(!txt) return;
    rememberAiCorrection(l,'draft', l.draftAi||'', txt);
    const via=outboundVia(l);
    if(!via){ toast('Укажите телефон клиента в карточке'); return; }
    sendLock[id]=true;
    pinOutbound(l, via);
    const extra={deliver:true, who:(PLATFORM_AUTH&&PLATFORM_AUTH.full_name)||l.takenBy||l.owner||'Менеджер'};
    if(l.pendingFile){ extra.file=l.pendingFile; extra.fileName=l.pendingName||'document.pdf'; }
    const msg=addMsg(l,'manager',txt,extra);
    l.draft=''; l.pendingFile=''; l.pendingName='';
    addLog(l,'Менеджер отправил черновик','Менеджер');
    saveLead(l);
    afterLeadSaved(l.id).then(ok=>{ if(ok) return sendLeadOutbound(l.id, msg.id); }).finally(()=>{ sendLock[id]=false; });
  });
  q('#editDraft') && q('#editDraft').addEventListener('click',()=>{const l=cur();draftsTyped[id]=l.draft;l.draft='';saveLead(l);});
  q('#dropDraft') && q('#dropDraft').addEventListener('click',()=>{const l=cur();l.draft='';l.draftAi='';l.pendingFile='';l.pendingName='';saveLead(l);});
  q('#takeBack') && q('#takeBack').addEventListener('click',()=>{const l=cur();l.handoff=false;l.autopilot=true;addLog(l,'Диалог возвращён ИИ','Менеджер');saveLead(l);});
  host.querySelectorAll('[data-f]').forEach(inp=>inp.addEventListener('change',()=>{const l=cur();const k=inp.dataset.f;l[k]=k==='budget'?parseBudget(inp.value):inp.value;if(k==='inn'){ applyInnKpp(l, inp.value); if(l.inn) inp.value=l.inn; } if(k==='direction'){ const next=topicForDirection(l.topic, l.direction); if(next!==l.topic) applyTopicToLead(l, next, l.company||l.name); if(rule('r_route')&&!l.takenAt&&!authManagerName()) l.owner=pickMgr(l); } if(LOCAL&&(k==='phone'||k==='inn'||k==='name'||k==='company')) attachClient(l);addLog(l,`Поле «${FIELD_N[k]}» изменено`,'Менеджер');saveLead(l,{full:k==='direction'}); if(k==='inn') lookupParty(l);}));
  const ownerSel=host.querySelector('#dealOwnerSel');
  if(ownerSel) ownerSel.addEventListener('change',()=>{
    const l=cur();
    const next=ownerSel.value;
    if((l.owner||'')===next) return;
    const prev=l.owner||'';
    l.owner=next;
    (l.tasks||[]).forEach(t=>{ if(!t.done && prev && t.who===prev) t.who=next||t.who; });
    addLog(l, next?('Ответственный сделки: '+next):'Ответственный сделки снят', managerWho());
    saveLead(l);
  });
  const innField=host.querySelector('[data-f="inn"]');
  const companyField=host.querySelector('[data-f="company"]');
  if(innField && companyField){
    let tips=host.querySelector('#cardInnTips');
    if(!tips){
      tips=document.createElement('div');
      tips.id='cardInnTips';
      tips.className='inn-tips';
      const wrap=document.createElement('div');
      wrap.className='inn-wrap';
      innField.parentNode.insertBefore(wrap, innField);
      wrap.appendChild(innField);
      wrap.appendChild(tips);
    }
    bindInnSuggest(innField, companyField, tips, {
      forceCompany:true,
      onParty:(p)=>{
        const l=cur();
        applyInnKpp(l, p.inn||innField.value);
        if(p.kpp) l.kpp=String(p.kpp).replace(/\D/g,'');
        if(p.name){ l.company=p.name; companyField.value=p.name; }
        l.party=p;
        if(LOCAL) attachClient(l);
        saveLead(l);
      },
    });
  }
  host.querySelectorAll('input[data-task]').forEach(cb=>cb.addEventListener('change',()=>{const l=cur();const t=l.tasks.find(t=>t.id===cb.dataset.task);t.done=cb.checked;addLog(l,(t.done?'Выполнена':'Возобновлена')+' задача: '+t.title,'Менеджер');saveLead(l);}));
  host.querySelectorAll('input[data-est]').forEach(inp=>inp.addEventListener('change',()=>{const l=cur();const it=l.docs.items[+inp.dataset.est];const k=inp.dataset.k;it[k]=k==='name'?inp.value:(Number(String(inp.value).replace(/\s/g,''))||0);saveLead(l);}));
  q('#makeInvoice') && q('#makeInvoice').addEventListener('click',()=>previewOffer(id,'invoice'));
  q('#makeProposal') && q('#makeProposal').addEventListener('click',()=>previewOffer(id,'proposal'));
  q('#addTaskBtn').addEventListener('click',()=>taskModal(id));
  q('#callBtn') && q('#callBtn').addEventListener('click',()=>callModal(id));
  q('#callBtnMob') && q('#callBtnMob').addEventListener('click',()=>callModal(id));
  q('#delLead').addEventListener('click',()=>confirmDeleteDeals([id]));
}

/* ---------- inbox ---------- */
function viewInbox(){
  const f=S.inboxFilter;
  const ls=S.leads.filter(l=>(f==='all'||l.channel===f||(f==='unread'&&l.unread))&&leadPass(l,'i_')).sort((a,b)=>((lastMsg(b)||{}).ts||b.createdAt)-((lastMsg(a)||{}).ts||a.createdAt));
  const btn=(k,n)=>`<button data-if="${k}" class="${f===k?'on':''}">${n}</button>`;
  return `<div class="inbox ${S.inboxId?'has-sel':''}"><div class="ilist"><div style="padding:8px 8px 0">${fbar([['q','q','Поиск по диалогам…'],['s','owner','Все ответственные',ownerOpts()],['s','dir','Все направления',dirOpts()]],'i_')}</div><div class="ifilter">${btn('all','Все')}${btn('unread','Непрочит.')}${btn('max','MAX')}${btn('tg','Telegram')}${btn('wa','WhatsApp')}${btn('site','Сайт')}${btn('call','Звонки')}</div>
  ${ls.length?ls.map(l=>{const m=lastMsg(l);return `<div class="iitem ${S.inboxId===l.id?'on':''}" data-ii="${l.id}">${chBadge(l.channel)}<div class="b"><div class="t"><span>${esc(l.name||l.handle||l.phone||'Без имени')}</span>${l.unread?'<span class="unread" style="margin-top:4px"></span>':''}<span class="small muted" style="font-weight:400">${m?fmtD(m.ts):''}</span></div><div class="p">${m?esc(previewText(m)):''}</div></div></div>`;}).join(''):'<div class="empty small">Диалогов нет</div>'}
  </div><div class="ipane" id="ipane">${S.inboxId?'':'<div class="empty">Выберите диалог в списке.<br><span class="small">MAX, Telegram, WhatsApp, заявки с сайта и звонки — в одной ленте.</span></div>'}</div></div>`;
}
/* ---------- calls ---------- */
function viewCalls(){
  const rows0=[]; S.leads.forEach(l=>{ if(!dealVisible(l)) return; (l.calls||[]).forEach(c=>rows0.push({l,c})); });
  rows0.sort((a,b)=>b.c.ts-a.c.ts);
  const cq=fnorm(F.c_q||''), cd=(F.c_q||'').replace(/\D/g,'');
  const rows=rows0.filter(({l,c})=>(!F.c_type||(F.c_type==='missed'?c.missed:(!c.missed&&c.dir===F.c_type)))&&inPeriod(c.ts,F.c_period||'')&&(!F.c_owner||(F.c_owner==='none'?!l.owner:l.owner===F.c_owner))&&(!F.c_dir||l.direction===F.c_dir)&&(!F.c_sum||(F.c_sum==='yes'?!!c.summary:!c.summary))&&(!cq||fnorm((l.name||'')+' '+(l.company||'')+' '+(c.summary||'')+' '+(c.transcript||'')).includes(cq)||(cd.length>=4&&String(c.phone||l.phone||'').replace(/\D/g,'').includes(cd))));
  const missed=rows.filter(r=>r.c.missed).length, tot=rows.length, talk=rows.reduce((s,r)=>s+(r.c.duration||0),0);
  return `<div class="kpis"><div class="kpi"><div class="l">Звонков</div><div class="v">${tot}</div></div><div class="kpi"><div class="l">Пропущено</div><div class="v" style="color:${missed?'var(--bad)':'inherit'}">${missed}</div><div class="s">на каждый — авто-задача «перезвонить за 15 мин»</div></div><div class="kpi"><div class="l">Время разговоров</div><div class="v">${Math.round(talk/60)} мин</div></div><div class="kpi"><div class="l">С ИИ-резюме</div><div class="v">${rows.filter(r=>r.c.summary).length}</div></div></div>
  <div class="panel"><h2>Журнал звонков · +7 (423) 2-799-759</h2>
  <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap"><button class="btn sm" data-sim="call0">Входящий: Артём, замена кассы, маркировка</button><button class="btn sm" data-sim="call1">Входящий: ресторан, iiko и Эвотор</button><button class="btn sm" data-sim="missed">Пропущенный</button></div>
  ${fbar([['q','q','Клиент, телефон, текст разговора…'],['s','type','Все звонки',[['in','Входящие'],['out','Исходящие'],['missed','Пропущенные']]],['s','period','За всё время',PERIODS.slice(1)],['s','owner','Все ответственные',ownerOpts()],['s','dir','Все направления',dirOpts()],['s','sum','Резюме ИИ: любые',[['yes','С резюме'],['no','Без резюме']]]],'c_')}
  ${rows.length?`<table><tr><th>Время</th><th>Клиент</th><th>Тип</th><th class="num">Длит.</th><th>Резюме ИИ</th></tr>${rows.map(({l,c})=>`<tr style="cursor:pointer" data-open="${l.id}"><td>${fmtT(c.ts)}</td><td>${chBadge(l.channel)} ${esc(l.name||c.phone)}<div class="small muted">${esc(c.phone||l.phone||'')}</div></td><td>${c.missed?'<span class="tag hand">пропущен</span>':c.dir==='out'?'исходящий':'входящий'}</td><td class="num">${c.duration?Math.floor(c.duration/60)+':'+String(c.duration%60).padStart(2,'0'):'—'}</td><td class="small">${esc(c.summary||'—')}</td></tr>`).join('')}</table>`:rows0.length?'<div class="small muted">Нет звонков по выбранным фильтрам.</div>':'<div class="small muted">Звонков пока нет. Сымитируйте звонок кнопками выше — так в CRM будут приходить события от АТС.</div>'}
  </div>`;
}
/* ---------- tasks ---------- */
function viewTasks(){
  const rows0=[]; S.leads.forEach(l=>{ if(!dealVisible(l)) return; (l.tasks||[]).forEach(t=>rows0.push({l,t})); });
  const tq=fnorm(F.t_q||''); const endToday=(()=>{const d=new Date(now()); d.setHours(23,59,59,999); return d.getTime();})();
  const whoOpts=[...new Set(rows0.map(r=>r.t.who).filter(Boolean))].sort().map(w=>[w,w]);
  const rows=rows0.filter(({l,t})=>(!F.t_who||t.who===F.t_who)&&(!F.t_src||(F.t_src==='auto'?t.auto:!t.auto))&&(!F.t_dir||l.direction===F.t_dir)&&(!F.t_stage||l.stage===F.t_stage)&&(!tq||fnorm(t.title+' '+(l.name||'')+' '+(l.company||'')).includes(tq))&&(!F.t_due||(F.t_due==='late'?(!t.done&&t.due<now()):F.t_due==='today'?(t.due<=endToday):F.t_due==='week'?(t.due<=now()+7*DAY):F.t_due==='later'?(t.due>now()+7*DAY):true)));
  const open=rows.filter(r=>!r.t.done).sort((a,b)=>a.t.due-b.t.due), done=rows.filter(r=>r.t.done).sort((a,b)=>b.t.due-a.t.due).slice(0,30);
  const late=open.filter(r=>r.t.due<now()).length;
  const tr=({l,t})=>`<tr><td><input type="checkbox" data-gt="${l.id}|${t.id}" ${t.done?'checked':''}></td><td>${esc(t.title)} ${t.auto?'<span class="tag">авто</span>':''}</td><td>${esc(t.who)}</td><td style="${!t.done&&t.due<now()?'color:var(--bad)':''}">${fmtT(t.due)}</td><td style="cursor:pointer" data-open="${l.id}">${chBadge(l.channel)} ${esc(l.name||l.handle||l.phone||'—')} ${dirTag(l)}</td><td><span class="tag">${esc(STAGE[l.stage].name)}</span></td></tr>`;
  return `<div class="kpis"><div class="kpi"><div class="l">Открытых задач</div><div class="v">${open.length}</div></div><div class="kpi"><div class="l">Просрочено</div><div class="v" style="color:${late?'var(--bad)':'inherit'}">${late}</div></div><div class="kpi"><div class="l">Создано автоматически</div><div class="v">${rows.length?Math.round(rows.filter(r=>r.t.auto).length/rows.length*100):0}%</div></div></div>
  ${fbar([['q','q','Задача или клиент…'],['s','who','Все исполнители',whoOpts],['s','due','Любой срок',[['late','Просроченные'],['today','До конца дня'],['week','Ближайшие 7 дней'],['later','Позже 7 дней']]],['s','src','Авто и ручные',[['auto','Только авто'],['manual','Только ручные']]],['s','dir','Все направления',dirOpts()],['s','stage','Все стадии',stageOpts()]],'t_')}
  <div class="panel"><h2>Открытые</h2>${open.length?`<table><tr><th></th><th>Задача</th><th>Исполнитель</th><th>Срок</th><th>Клиент</th><th>Стадия</th></tr>${open.map(tr).join('')}</table>`:'<div class="small muted">Всё сделано</div>'}</div>
  ${done.length?`<div class="panel"><h2>Выполненные</h2><table>${done.map(tr).join('')}</table></div>`:''}`;
}
/* ---------- renewals ---------- */
function renewalRows(){
  const rows=[]; const t=now();
  S.leads.forEach(l=>{ if(!dealVisible(l)) return; if(l.licUntil) rows.push({l,kind:'Лицензия СБИС (Saby)',until:l.licUntil,days:Math.round((l.licUntil-t)/DAY),sent:(l.flags||{}).licNotified}); if(l.ofdUntil) rows.push({l,kind:'Ключ ОФД',until:l.ofdUntil,days:Math.round((l.ofdUntil-t)/DAY),sent:(l.flags||{}).ofdNotified}); if(l.fnUntil) rows.push({l,kind:'Фискальный накопитель',until:l.fnUntil,days:Math.round((l.fnUntil-t)/DAY),sent:(l.flags||{}).fnNotified}); });
  return rows.sort((a,b)=>a.until-b.until);
}
function viewRenewals(){
  const rowsAll=renewalRows(); const rows=rowsAll.filter(r=>(!F.r_kind||r.kind===F.r_kind)&&(!F.r_win||r.days<=+F.r_win)&&(!F.r_status||(F.r_status==='sent'?r.sent:!r.sent))&&(!F.r_owner||r.l.owner===F.r_owner)&&(!F.r_q||fnorm((r.l.name||'')+' '+(r.l.company||'')+' '+(r.l.inn||'')).includes(fnorm(F.r_q)))); const soon=rows.filter(r=>r.days<=30), q=rows.filter(r=>r.days>30&&r.days<=90);
  const ofdSum = soon.filter(r=>r.kind==='Ключ ОФД').length*450*12;
  return `<div class="kpis"><div class="kpi"><div class="l">Касс на сервисе</div><div class="v">${new Set(rows.map(r=>r.l.id)).size}</div></div><div class="kpi"><div class="l">Истекает ≤ 30 дней</div><div class="v" style="color:${soon.length?'var(--warn)':'inherit'}">${soon.length}</div><div class="s">${ofdSum?'продление ОФД ≈ '+money(ofdSum):''}</div></div><div class="kpi"><div class="l">Истекает за 31–90 дней</div><div class="v">${q.length}</div></div></div>
  ${fbar([['q','q','Клиент или ИНН…'],['s','kind','Все виды',[['Ключ ОФД','Ключ ОФД'],['Фискальный накопитель','Фискальный накопитель'],['Лицензия СБИС (Saby)','Лицензия СБИС (Saby)']]],['s','win','Любой срок',[['0','Уже истекло'],['30','≤ 30 дней'],['90','≤ 90 дней'],['365','≤ года']]],['s','status','Любой статус',[['sent','ИИ уведомил'],['pending','Ещё не уведомлён']]],['s','owner','Все ответственные',ownerOpts()]],'r_')}
  <div class="panel"><h2>Сроки ФН, ОФД и лицензий СБИС</h2>${rows.length?`<table><tr><th>Клиент</th><th>Что</th><th>До</th><th class="num">Осталось</th><th>Статус</th></tr>${rows.map(r=>`<tr style="cursor:pointer" data-open="${r.l.id}"><td>${chBadge(r.l.channel)} ${esc(r.l.name||r.l.phone||'—')}${r.l.company?' <span class="muted">· '+esc(r.l.company)+'</span>':''}</td><td>${r.kind}</td><td>${fmtDY(r.until)}</td><td class="num" style="${r.days<=30?'color:var(--warn);font-weight:600':''}">${r.days} дн.</td><td>${r.sent?'<span class="tag ok">ИИ уведомил клиента</span>':r.days<=30?'<span class="tag hand">ждёт таймера</span>':'<span class="tag">на контроле</span>'}</td></tr>`).join('')}</table>`:'<div class="small muted">Пока нет запущенных касс. Сроки появятся, когда сделка по кассам перейдёт в «Запущено · на сервисе».</div>'}</div>`;
}
/* ---------- team ---------- */
function viewTeam(){
  const t=team();
  const opts=k=>Object.entries(ROUTING).map(([v,n])=>`<option value="${v}" ${v===k?'selected':''}>${esc(n)}</option>`).join('');
  const groups=[...new Set(t.map(m=>m.group))];
  const counts=Object.keys(ROUTING).filter(k=>k!=='none').map(k=>`<div class="kpi"><div class="l">${esc(ROUTING[k])}</div><div class="v">${members(k).length}</div></div>`).join('');
  return `<div class="banner info">Состав берётся из раздела офиса <a href="/users">«Люди»</a>. Здесь настраивается только распределение сделок и задач в CRM. Неактивные ничего не получают. Убрать из CRM можно кнопкой «Удалить» — из «Людей» человек не пропадёт.</div>
  <div class="kpis">${counts}</div>
  <div class="panel"><h2>Эскалации</h2><div class="grid2"><div class="fld"><label>Кому уходят эскалации ИИ (запрос человека, госзакупки, крупный бюджет, конфликт)</label><select id="escSel">${t.filter(m=>m.active!==false).map(m=>`<option ${m.name===rop()?'selected':''}>${esc(m.name)}</option>`).join('')}</select></div><div class="small muted" style="align-self:end">Выберите руководителя. Список — из «Людей» с активным статусом в CRM.</div></div></div>
  ${t.length?groups.map(g=>`<div class="panel"><h2>${esc(g)}</h2><table><tr><th>Сотрудник</th><th>Должность</th><th>Вн. номер</th><th>Распределение</th><th class="num">В работе</th><th>Активен</th><th></th></tr>
  ${t.map((m,i)=>m.group!==g?'':`<tr style="${m.active===false?'opacity:.55':''}"><td><b>${esc(m.name)}</b></td><td class="small">${esc(m.role)}</td><td>${esc(m.ext||'—')}</td><td><select class="btn sm" data-tm="${i}" data-k="routing">${opts(m.routing)}</select></td><td class="num">${openLoad(m.name)}</td><td><label class="sw"><input type="checkbox" data-tm="${i}" data-k="active" ${m.active!==false?'checked':''}><span></span></label></td><td><button class="btn sm ghost" type="button" data-tm-del="${i}" style="color:var(--bad)">Удалить</button></td></tr>`).join('')}
  </table></div>`).join(''):`<div class="panel"><div class="small muted">Пока никого нет. Добавьте сотрудников в <a href="/users">«Люди»</a> — они появятся здесь автоматически.</div></div>`}
  <div class="panel"><h2>Люди офиса</h2><div class="small muted" style="margin-bottom:10px">Новых сотрудников заводят в офисе, не в CRM.</div><a class="btn pri" href="/users">Открыть «Люди»</a></div>`;
}
/* ---------- automation ---------- */
function viewAutomation(){
  const sla=S.settings.stageSla||{};
  const slaRows=STAGES.filter(s=>!['won','lost'].includes(s.id)).map(s=>`<tr><td>${esc(s.name)}</td><td class="num"><input type="number" min="0" step="0.5" data-stage-sla="${s.id}" value="${sla[s.id]!=null?sla[s.id]:0}" style="width:80px;text-align:right"></td></tr>`).join('');
  return `<div class="panel"><div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap"><div style="flex:1;min-width:240px"><h2 style="margin:0">Автоответ</h2></div><label class="sw"><input type="checkbox" id="gAuto" ${S.settings.autopilot?'checked':''}><span></span></label></div></div>
  <div class="panel"><h2>Срок этапа (авто)</h2>
  <div class="small muted" style="margin-bottom:10px"><b>0</b> — без автосрока.</div>
  <table><tr><th>Этап</th><th class="num">Дней</th></tr>${slaRows}</table>
  </div>
  <div class="panel"><h2>Сценарии автоматизации</h2>
  ${RULES.map(r=>`<div class="rule"><div><div class="ti">${esc(r.t)}</div><div class="de">${esc(r.d)}</div></div><label class="sw"><input type="checkbox" data-rule="${r.id}" ${rule(r.id)?'checked':''}><span></span></label></div>`).join('')}
  </div>`;
}
/* ---------- dashboard ---------- */
function viewDashboard(){
  const L=S.leads.filter(l=>leadPass(l,'d_')), n=L.length;
  const by=k=>L.filter(l=>l.channel===k).length;
  const reached=id=>L.filter(l=>!['lost','ticket'].includes(l.stage)&&STAGE[l.stage].i>=STAGE[id].i).length + L.filter(l=>l.stage==='lost'&&(l.log||[]).some(x=>x.text.includes('→ '+STAGE[id].name))).length;
  const sales=L.filter(l=>l.stage!=='ticket'), act=sales.filter(l=>!['won','lost'].includes(l.stage));
  const pipe=act.reduce((s,l)=>s+(Number(l.budget)||estTotal(l.docs)||0),0);
  const msgs=L.flatMap(l=>l.messages||[]); const aiM=msgs.filter(m=>m.from==='ai').length, manM=msgs.filter(m=>m.from==='manager').length;
  const frt=[]; L.forEach(l=>{const ms=l.messages||[];const c=ms.findIndex(m=>m.from==='client');if(c<0)return;const r=ms.slice(c+1).find(m=>m.from==='ai'||m.from==='manager');if(r)frt.push((r.ts-ms[c].ts)/1000);});
  const avgFrt=frt.length?Math.round(frt.reduce((a,b)=>a+b,0)/frt.length):0;
  const funnel=['new','qual','solution','proposal','invoice','deploy','won'];
  const maxF=Math.max(1,reached('new'));
  const tasks=L.flatMap(l=>l.tasks||[]);
  const tickets=L.filter(l=>l.stage==='ticket'||l.direction==='Сервис и техподдержка').length;
  const bar=(label,v,max,color)=>`<div class="br"><span>${label}</span><div class="tr"><i style="width:${max?v/max*100:0}%;${color?'background:'+color:''}"></i></div><span class="num">${v}</span></div>`;
  return fbar([['s','period','За всё время',PERIODS.slice(1)],['s','dir','Все направления',dirOpts()],['s','owner','Все ответственные',ownerOpts()],['s','ch','Все каналы',chOpts()]],'d_')+`<div class="kpis">
    <div class="kpi"><div class="l">Обращений всего</div><div class="v">${n}</div><div class="s">продажи ${sales.length} · сервис ${tickets}</div></div>
    <div class="kpi"><div class="l">Сумма в воронке</div><div class="v">${money(pipe)}</div><div class="s">по бюджетам и сметам</div></div>
    <div class="kpi"><div class="l">Конверсия в оплату</div><div class="v">${sales.length?Math.round(reached('deploy')/sales.length*100):0}%</div><div class="s">${reached('deploy')} из ${sales.length}</div></div>
    <div class="kpi"><div class="l">Ответов от ИИ</div><div class="v">${aiM+manM?Math.round(aiM/(aiM+manM)*100):0}%</div><div class="s">${aiM} ИИ · ${manM} менеджер</div></div>
    <div class="kpi"><div class="l">Время первого ответа</div><div class="v">${avgFrt<60?avgFrt+' с':Math.round(avgFrt/60)+' мин'}</div><div class="s">среднее</div></div>
    <div class="kpi"><div class="l">Авто-задач</div><div class="v">${tasks.length?Math.round(tasks.filter(t=>t.auto).length/tasks.length*100):0}%</div><div class="s">${tasks.length} задач всего</div></div>
  </div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px">
  <div class="panel"><h2>Воронка продаж (дошли до этапа)</h2><div class="bars">${funnel.map(id=>bar(esc(STAGE[id].name),reached(id),maxF)).join('')}</div></div>
  <div class="panel"><h2>Направления</h2><div class="bars">${DIRS.map(d=>bar(esc(DIR_SHORT[d]),L.filter(l=>l.direction===d).length,n,'#8b8bf5')).join('')}${bar('Не определено',L.filter(l=>!l.direction).length,n,'#cfd3dc')}</div></div>
  <div class="panel"><h2>Источники</h2><div class="bars">${['max','tg','wa','site','call'].map(k=>bar(chBadge(k)+' '+CH[k].n,by(k),n,`var(--${k})`)).join('')}</div></div>
  </div>`;
}
/* ---------- integrations ---------- */
function viewIntegrations(){
  const card=(t,b)=>`<div class="panel" style="margin:0"><h2>${t}</h2><div class="small" style="line-height:1.6">${b}</div></div>`;
  const code=s=>`<code style="white-space:pre-wrap;display:block;background:var(--input-bg);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:8px;font-size:12px">${s}</code>`;
  return `<div class="banner">Прототип работает целиком: воронка, ИИ-агент, автоматизации, хранение данных. Каналы и АТС здесь <b>симулируются</b>, потому что веб-страница не принимает вебхуки. Для боевого запуска нужен шлюз — схема ниже.</div>
  <div class="panel"><h2>Архитектура для WorldCashbox</h2>
  <div class="arch">
    <div class="colA">
      <div class="anode"><b>${chBadge('max')} MAX</b>Bot API, webhook-подписка. Организация верифицируется на business.max.ru. Основной канал в РФ</div>
      <div class="anode"><b>${chBadge('tg')} Telegram</b>Bot API или Telegram Business — ответы от аккаунта компании</div>
      <div class="anode"><b>${chBadge('wa')} WhatsApp</b>Через провайдера (Wazzup, Green-API). В РФ заблокирован с февраля 2026 — только дополнительный канал</div>
      <div class="anode"><b>${chBadge('site')} Сайты</b>Формы worldcashbox.ru, digital.worldcashbox.ru, evoboxvl.ru → webhook</div>
      <div class="anode"><b>${chBadge('call')} Телефония</b>Номер +7 (423) 2-799-759 у оператора с API (Mango Office, UIS, Sipuni, Asterisk): события и записи звонков</div>
    </div>
    <div class="arrow">→</div>
    <div class="colA">
      <div class="anode core"><b>Своя CRM WorldCashbox</b>Это приложение — без Битрикс24 и подписок. Фронтенд как в прототипе, плюс свой backend (Node.js + PostgreSQL) на VPS в РФ (152-ФЗ): лиды, сделки, задачи, команда, движок автоматизаций, вход сотрудников</div>
      <div class="anode core"><b>ИИ-агент (Claude API)</b>Инструменты: update_lead, route, create_ticket, book_meeting, make_estimate, handoff. Промпт и прайс — во вкладке «ИИ-агент»</div>
      <div class="anode core"><b>Планировщик</b>Таймеры: дожим КП, контроль оплаты, реактивация, продление ОФД и замена ФН</div>
    </div>
    <div class="arrow">→</div>
    <div class="colA">
      <div class="anode"><b>1С</b>Счета, оплаты (смена стадии по факту оплаты), остатки склада для резерва</div>
      <div class="anode"><b>Эвотор / ЛК ОФД</b>Данные о кассах клиентов и сроках ФН и ключей ОФД — для автопродлений (через API, где доступно)</div>
      <div class="anode"><b>Распознавание речи</b>Yandex SpeechKit или Whisper — расшифровка звонков</div>
      <div class="anode"><b>Saby (СБИС)</b>Компания уже работает в Saby: ЭДО (договоры, УПД), проверка контрагента по ИНН, записи звонков контакт-центра, сотрудники — через API Saby</div>
    </div>
  </div></div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px">
  ${card('Вебхук сообщения → CRM',code(`POST /api/incoming
{ "channel": "max" | "tg" | "wa" | "site",
  "contact": { "handle": "...", "phone": "...", "name": "..." },
  "text": "Открываю магазин, нужна касса с ЕГАИС…" }`)+'Шлюз находит клиента по handle или телефону, добавляет сообщение и запускает агента — так же, как кнопка «Входящий лид».')}
  ${card('Вебхук звонка → CRM',code(`POST /api/call
{ "phone": "+7…", "direction": "in",
  "status": "answered" | "missed",
  "duration": 204, "record_url": "…" }`)+'Запись отправляется в SpeechKit, расшифровка — агенту. Click-to-call: CRM вызывает API АТС, и та соединяет менеджера с клиентом.')}
  ${card('Вебхук оплаты из 1С → CRM',code(`POST /api/payment
{ "invoice": "…", "inn": "2540…", "amount": 48500, "status": "paid" }`)+'Сделка сама переходит в «Оплачено · внедрение» и запускает чек-лист: резерв, регистрация ККТ, ОФД, ЕГАИС и маркировка, выезд инженера.')}
  ${card('Своя CRM: из чего состоит',`• <b>Фронтенд</b> — этот интерфейс: воронка, мессенджеры, телефония, задачи, продления, команда.<br>• <b>Backend</b> — Node.js (NestJS/Fastify) + PostgreSQL, REST API и WebSocket для живых обновлений. Те же сущности, что в прототипе: lead, message, call, task, team, settings.<br>• <b>Шлюз каналов</b> — модуль backend'а: вебхуки MAX и Telegram, провайдер WhatsApp, формы сайтов, АТС.<br>• <b>Планировщик</b> — cron/BullMQ: дожим КП, оплаты, реактивация, ОФД и ФН.<br>• <b>ИИ-агент</b> — Claude API с инструментами (update_lead, create_task, route…).<br>• <b>Вход</b> — по корпоративной почте, роли: менеджер, инженер, руководитель.`)}
  ${card('Порядок запуска своей CRM',`1. VPS в РФ, домен crm.worldcashbox.ru, PostgreSQL.<br>2. Backend: перенести модель данных и 16 сценариев из прототипа (≈2–3 недели силами программистов техотдела).<br>3. Каналы: бот MAX (business.max.ru), бот Telegram, формы трёх сайтов, вебхуки АТС, внутренние номера сотрудников — для маршрутизации звонков.<br>4. Интеграции: 1С (счета, оплаты, остатки), Saby (ЭДО, проверка по ИНН), ЛК ОФД / Эвотор (сроки ФН и ОФД).<br>5. Claude API для агента, SpeechKit для звонков.<br>6. Импорт клиентов и сроков касс из 1С или Saby.<br>7. 2 недели режим второго пилота, затем автопилот.`)}
  </div>`;
}
/* ---------- settings ---------- */
function viewSettings(){
  const st=S.settings;
  const ta=(k,l,rows,hint)=>`<div class="fld full" style="margin-bottom:10px"><label>${l}</label><textarea data-s="${k}" rows="${rows}">${esc(st[k])}</textarea>${hint?`<div class="small muted">${hint}</div>`:''}</div>`;
  return `<div class="panel"><h2>Настройки ИИ-агента</h2><div class="small muted" style="margin-bottom:12px">Из этих данных собирается промпт агента в переписке. Карточки ИИ-сотрудников — в разделе <a href="/desk/staff">«Агенты»</a>, диалог с помощником — в <a href="/desk/workspace">«Кабинете»</a>. Изменения сразу применяются ко всем новым ответам.</div>
  <div class="grid2"><div class="fld"><label>Компания</label><input data-s="companyName" value="${esc(st.companyName)}"></div><div class="fld"><label>Порог бюджета для эскалации руководителю, ₽</label><input data-s="handoffBudget" value="${esc(st.handoffBudget)}"></div></div><br>
  ${ta('profile','О компании',4)}
  ${ta('services','Товары, услуги и известные цены (по строке)',10,'ИИ называет клиенту только цены из этого списка. Позиции без цены в смете менеджер заполняет из актуального прайса.')}
  <div class="small muted" style="margin-bottom:10px">Сотрудники, распределение и эскалации настраиваются на вкладке <a href="#team">«Команда»</a>.</div>
  <div class="fld full"><label>Тон общения</label><input data-s="tone" value="${esc(st.tone)}"></div>
  </div>
  ${LOCAL && ownBase()?`<div class="panel"><h2>Данные Saby и резервные копии</h2><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-imp-open="clients">Импорт клиентов</button><button class="btn" data-imp-open="catalog">Импорт каталога</button><button class="btn" data-cl-remove>Удалить клиентов по файлу</button><button class="btn" id="bkExport">Резервная копия</button><button class="btn" id="bkImport">Восстановить из копии</button></div><div id="sabySyncAllBox" style="margin-top:12px"><div class="small muted">Загрузка статуса полной синхронизации…</div></div></div>`:''}
  <div class="panel"><h2>Сервис</h2><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="resetSettings">Вернуть настройки WorldCashbox по умолчанию</button></div></div>`;
}

/* ============================ MODALS ============================ */
function openModal(html){ $('#mbox').innerHTML=html; $('#modal').classList.add('on'); }
let STAGE_NOTE_WAIT=null;
function closeModal(){ $('#modal').classList.remove('on'); const box=$('#mbox'); if(box){ box.innerHTML=''; box.style.width=''; box.style.maxWidth=''; } if(STAGE_NOTE_WAIT){ const done=STAGE_NOTE_WAIT; STAGE_NOTE_WAIT=null; done(null); } }
function askStageNote(to){
  return new Promise(resolve=>{
    const lost=to==='lost';
    STAGE_NOTE_WAIT=resolve;
    openModal(`<h2>${lost?'Отказ по сделке':'Смена этапа'}</h2>
      <div class="small muted" style="margin-bottom:8px">Этап: ${esc((STAGE[to]&&STAGE[to].name)||to)}</div>
      ${lost?`<div class="fld full"><label>Причина отказа</label><input id="stReason" placeholder="Цена, сроки, ушли к другому, передумали…"></div>`:''}
      <div class="fld full"><label>Комментарий${lost?'':' (можно пусто)'}</label><textarea id="stNote" rows="3" placeholder="Что решили с клиентом"></textarea></div>
      <div class="mrow"><button class="btn" id="mNo" type="button">Отмена</button><button class="btn pri" id="mGo" type="button">${lost?'Закрыть отказом':'Перевести'}</button></div>`);
    const reasonEl=document.getElementById('stReason');
    const noteEl=document.getElementById('stNote');
    setTimeout(()=>{ (reasonEl||noteEl||{}).focus && (reasonEl||noteEl).focus(); }, 40);
    const cancel=document.getElementById('mNo');
    const go=document.getElementById('mGo');
    if(cancel) cancel.onclick=()=>{ STAGE_NOTE_WAIT=null; closeModal(); resolve(null); };
    if(go) go.onclick=()=>{
      const note=String((noteEl&&noteEl.value)||'').trim();
      const reason=lost?String((reasonEl&&reasonEl.value)||'').trim():'';
      if(lost && !reason){ toast('Укажите причину отказа'); return; }
      STAGE_NOTE_WAIT=null;
      closeModal();
      resolve({note, reason});
    };
  });
}
async function managerMoveStage(l, to){
  if(!l || l.stage===to) return false;
  const ans=await askStageNote(to);
  if(!ans) return false;
  await moveStage(l, to, managerWho());
  if(ans.note){
    addMsg(l,'system','Комментарий к этапу: '+ans.note);
    addLog(l,'Комментарий к этапу: '+ans.note, managerWho());
  }
  if(to==='lost'){
    l.lostReason=ans.reason;
    addMsg(l,'system','Причина отказа: '+ans.reason);
    addLog(l,'Причина отказа: '+ans.reason, managerWho());
  }
  return true;
}
function confirmModal(text,fn){ openModal(`<h2>${esc(text)}</h2><div class="mrow"><button class="btn" id="mNo">Отмена</button><button class="btn pri" id="mYes" style="background:var(--bad);border-color:var(--bad)">Удалить</button></div>`); $('#mNo').onclick=closeModal; $('#mYes').onclick=()=>{closeModal();fn();}; }
function leadModal(){
  openModal(`<h2>Входящее обращение (симуляция вебхука)</h2>
  <div class="small muted" style="margin-bottom:10px">Выберите типовой сценарий WorldCashbox или напишите своё сообщение. CRM создаст лида, а ИИ-агент ответит в том же канале.</div>
  <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:12px">${PRESETS.map((p,i)=>`<button class="btn" style="justify-content:flex-start;white-space:normal;text-align:left" data-pr="${i}">${chBadge(p.ch)} <span><b>${esc(p.name)}</b> — ${esc(p.text.slice(0,95))}…</span></button>`).join('')}</div>
  <div class="grid2"><div class="fld"><label>Канал</label><select id="nCh"><option value="max">MAX</option><option value="tg">Telegram</option><option value="wa">WhatsApp</option><option value="site">Сайт</option></select></div><div class="fld"><label>Имя / контакт</label><input id="nName" placeholder="Например, Андрей"></div>
  <div class="fld full"><label>Сообщение клиента</label><textarea id="nText" rows="3" placeholder="Здравствуйте, нужна касса для…"></textarea></div></div>
  <div class="mrow"><button class="btn" id="mNo">Отмена</button><button class="btn pri" id="mGo">Отправить как клиент</button></div>`);
  $('#mNo').onclick=closeModal;
  crmRoot().querySelectorAll('[data-pr]').forEach(b=>b.onclick=()=>{const p=PRESETS[+b.dataset.pr];closeModal();const l=incomingMessage(p.ch,{name:p.name,handle:p.handle+(S.leads.some(x=>x.handle===p.handle)?'_'+Date.now().toString(36).slice(-4):'')},p.text);toast(`Новое обращение: ${CH[p.ch].n} — ИИ отвечает`);openLead(l.id);});
  $('#mGo').onclick=()=>{const t=$('#nText').value.trim();if(!t)return;const nm=$('#nName').value.trim()||'Клиент';const ch=$('#nCh').value;closeModal();const l=incomingMessage(ch,{name:nm,handle:ch+':'+nm.toLowerCase().replace(/\s+/g,'_')+'_'+Date.now().toString(36).slice(-4)},t);openLead(l.id);};
}
function callSimModal(){
  openModal(`<h2>Событие телефонии (симуляция АТС)</h2>
  <div style="display:flex;flex-direction:column;gap:6px">
  ${CALL_PRESETS.map((p,i)=>`<button class="btn" style="justify-content:flex-start;white-space:normal;text-align:left" data-cp="${i}">${chBadge('call')} <span><b>Входящий: ${esc(p.name)}</b> — ${esc(p.transcript.split('\n')[1].slice(8,115))}…</span></button>`).join('')}
  <button class="btn" style="justify-content:flex-start" data-cp="missed">${chBadge('call')} <b>Пропущенный звонок</b>&nbsp;с нового номера</button>
  </div><div class="mrow"><button class="btn" id="mNo">Закрыть</button></div>`);
  $('#mNo').onclick=closeModal;
  crmRoot().querySelectorAll('[data-cp]').forEach(b=>b.onclick=()=>{closeModal();simCall(b.dataset.cp);});
}
async function simCall(k){
  if(k==='missed'){ const r=()=>Math.floor(10+Math.random()*89); const ph=`+7 9${r()} ${Math.floor(100+Math.random()*899)}-${r()}-${r()}`; const l=await incomingCall({name:'',phone:ph},true); toast('Пропущенный звонок → задача «перезвонить за 15 мин»'); return l; }
  const p=CALL_PRESETS[+k.replace('call','')]; toast('Входящий звонок: '+p.name+' — ИИ расшифровывает и анализирует'); return incomingCall(p,false);
}
function callModal(id){
  const l=S.leads.find(x=>x.id===id);
  openModal(`<h2>Звонок: ${esc(l.name||l.phone||'клиент')}</h2>
  <div class="fld"><label>Телефон</label><input id="cPh" value="${esc(l.phone||'')}" placeholder="+7…"></div>
  <div class="fld"><label>Расшифровка / заметки</label><textarea id="cTr" rows="7" placeholder="2 точки, нужны Эвотор + сканеры, пиво — ЕГАИС, открытие 1 декабря, решение за владельцем…"></textarea></div>
  <div class="grid2"><div class="fld"><label>Длительность, мин</label><input id="cDur" value="5"></div><div class="fld"><label>Результат</label><select id="cRes"><option value="ok">Состоялся</option><option value="missed">Не дозвонились</option></select></div></div>
  <div class="mrow"><button class="btn" id="mNo">Отмена</button><button class="btn pri" id="mGo">Сохранить и проанализировать</button></div>`);
  $('#mNo').onclick=closeModal;
  $('#mGo').onclick=async()=>{
    const x=clone(S.leads.find(y=>y.id===id)); const res=$('#cRes').value; const tr=$('#cTr').value.trim(); const ph=$('#cPh').value.trim(); if(ph) x.phone=ph;
    const c={id:uid('c'),ts:now(),dir:'out',missed:res==='missed',duration:res==='missed'?0:Math.round((parseFloat($('#cDur').value)||1)*60),phone:x.phone,transcript:tr,summary:''};
    x.calls=x.calls||[]; x.calls.push(c); closeModal();
    if(res==='missed'){ addMsg(x,'system','Исходящий звонок: не дозвонились'); addTask(x,'Повторный звонок',120,x.owner||pickMgr(x)); clientNotify(x,'Здравствуйте! Не смогли до Вас дозвониться. Когда удобно поговорить? Можно ответить здесь.'); saveLead(x); return; }
    addMsg(x,'manager',tr||'(без заметок)',{kind:'call',callId:c.id,duration:c.duration,summary:'Исходящий звонок, '+Math.round(c.duration/60)+' мин'});
    saveLead(x); if(tr && rule('r_callsum')) await summarizeCall(id,c.id);
  };
}
function localInputValue(ts){
  const d=new Date(ts), p=n=>String(n).padStart(2,'0');
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
const EARLY_STAGES = ['new','qual','solution','proposal','invoice'];
async function finishDeal(id, to){
  const src=S.leads.find(x=>x.id===id);
  if(!src || src.stage===to) { toast(to==='won'?'Сделка уже закрыта успешно':'Сделка уже в отказе'); return; }
  const l=clone(src);
  const moved=await managerMoveStage(l, to);
  if(!moved) return;
  saveLead(l,{full:true});
  toast(to==='won'?'Сделка закрыта: клиент запущен':'Сделка закрыта: отказ');
}
async function markDealPaid(id){
  const src=S.leads.find(x=>x.id===id);
  if(!src) return;
  const l=clone(src);
  l.sabyInvoice=Object.assign({}, l.sabyInvoice||{}, {paid:true, state: (l.sabyInvoice&&l.sabyInvoice.state)||'Оплата отмечена менеджером', paidAt:now()});
  addMsg(l,'system','Оплата счёта отмечена в сделке');
  addLog(l,'Оплата привязана вручную','Менеджер');
  if(EARLY_STAGES.includes(l.stage)) await moveStage(l,'deploy','Менеджер');
  saveLead(l,{full:true});
  toast('Оплата привязана. Сделка на внедрении.');
}
function sabyStatePaid(state){
  const s=String(state||'').toLowerCase().replace(/ё/g,'е');
  if(/не\s*оплач|неопл|без оплат/.test(s)) return false;
  return /оплач|оплат/.test(s);
}
async function checkSabyPayment(id){
  const l=S.leads.find(x=>x.id===id);
  const inn=innDigits((l&&l.inn)||'');
  if(!l || !inn){ toast('Укажите ИНН в сделке — без него СБИС не сверить'); return; }
  const btn=document.getElementById('sabyPayCheck');
  if(btn) btn.disabled=true;
  toast('Сверяю оплату со СБИС…', 6000);
  try{
    const headers=sabyAuthHeaders();
    if(!headers){ toast('Войдите в офис'); return; }
    const r=await deskFetch('/api/v1/desk/saby/history/sync',{method:'POST',headers,body:JSON.stringify({inn, with_messages:false})});
    const data=await r.json().catch(()=>({}));
    if(!r.ok){ toast(_sabyErr(data, r.status)); return; }
    const inv=l.sabyInvoice||{};
    const norm=s=>String(s||'').replace(/\D/g,'').replace(/^0+/,'');
    const items=(data.items||[]).filter(it=>it && it.kind==='invoice');
    const hit=items.find(it=>(inv.id && it.saby_id===inv.id) || (inv.number && norm(it.number) && norm(it.number)===norm(inv.number)));
    if(hit && sabyStatePaid(hit.state)){
      toast('СБИС подтвердил оплату. Сделка перейдёт на внедрение.');
      if(window.__wcbPullLeads) await window.__wcbPullLeads();
    }else if(hit){
      toast('В СБИС счёт № '+(hit.number||inv.number||'—')+' сейчас: «'+(hit.state||'без состояния')+'». Если платёж уже привязан — нажмите «Оплата пришла».', 7000);
    }else if(!inv.number && !inv.id){
      toast('В сделке нет счёта из СБИС. Сначала «Создать в СБИС» или отметьте «Оплата пришла».', 6000);
    }else{
      toast('Счёт в истории СБИС не найден. Если оплата уже есть — «Оплата пришла».', 6000);
    }
  }catch(e){ toast('СБИС: '+(e.message||e)); }
  finally{ if(btn) btn.disabled=false; }
}
function taskModal(id){
  const defDue=localInputValue(now()+2*3600000);
  openModal(`<h2>Запланировать событие</h2>
    <div class="fld"><label>О чём напомнить</label><input id="tT" placeholder="Позвонить, встреча, отправить договор"></div>
    <div class="grid2">
      <div class="fld"><label>Кто</label><select id="tW">${[...team().filter(m=>m.active!==false&&m.routing!=='none').map(m=>m.name),'Склад'].map(x=>`<option>${esc(x)}</option>`).join('')}</select></div>
      <div class="fld"><label>Дата и время</label><input type="datetime-local" id="tDue" value="${defDue}"></div>
      <div class="fld"><label>Или через, часов</label><input id="tH" type="number" min="0" step="0.5" placeholder="например 2"></div>
    </div>
    <div class="mrow"><button class="btn" id="mNo">Отмена</button><button class="btn pri" id="mGo">Запланировать</button></div>`);
  $('#mNo').onclick=closeModal;
  const syncFromHours=()=>{
    const h=parseFloat($('#tH').value);
    if(!(h>=0)) return;
    $('#tDue').value=localInputValue(now()+Math.round(h*3600000));
  };
  $('#tH').addEventListener('input', syncFromHours);
  $('#tH').addEventListener('change', syncFromHours);
  $('#mGo').onclick=()=>{
    const t=$('#tT').value.trim(); if(!t) return;
    const raw=$('#tDue').value;
    const dueTs=raw? new Date(raw).getTime() : NaN;
    if(!Number.isFinite(dueTs)){ toast('Укажите дату и время'); return; }
    const mins=Math.max(1, Math.round((dueTs-now())/60000));
    const l=clone(S.leads.find(x=>x.id===id));
    addTask(l,t,mins,$('#tW').value,false);
    closeModal(); saveLead(l);
  };
}

/* ============================ GLOBAL EVENTS ============================ */
document.addEventListener('click',e=>{
  const shot=e.target.closest&&e.target.closest('[data-photo]'); if(shot){ e.preventDefault(); openPhoto(shot.dataset.photo); return; }
  const df=e.target.closest('[data-df]'); if(df){S.dirFilter=df.dataset.df;render();return;}
  const t=e.target.closest('[data-if]'); if(t){S.inboxFilter=t.dataset.if;render();return;}
  const ii=e.target.closest('[data-ii]'); if(ii){S.inboxId=ii.dataset.ii;S.mtab='chat';S.talk='chat';const l=S.leads.find(x=>x.id===S.inboxId);if(l&&l.unread){l.unread=false;} render();return;}
  const op=e.target.closest('[data-open]'); if(op && !e.target.matches('input')){ closeModal(); openLead(op.dataset.open); return; }
  const sim=e.target.closest('[data-sim]'); if(sim){simCall(sim.dataset.sim);return;}
  if(e.target.id==='runTimersBtn'){runTimers(true);return;}
  const tmDel=e.target.closest&&e.target.closest('[data-tm-del]');
  if(tmDel){
    const i=+tmDel.dataset.tmDel; const m=team()[i]; if(!m) return;
    confirmModal('Убрать «'+m.name+'» из CRM? В разделе «Люди» запись останется.', ()=>{
      const name=m.name;
      const key=m.id||m.name;
      S.settings.teamHidden=[...new Set([...(S.settings.teamHidden||[]), key].filter(Boolean))];
      S.settings.team=team().filter((_,j)=>j!==i);
      if(S.settings.escalation===name) S.settings.escalation=(team().find(x=>x.active!==false&&x.routing==='head')||team().find(x=>x.active!==false)||{}).name||'';
      saveSettings();
      S.leads.filter(l=>l.owner===name).forEach(l=>{ const x=clone(l); x.owner=''; addLog(x,'Ответственный убран из CRM: '+name,'Менеджер'); saveLead(x); });
      toast('Убран из CRM');
    });
    return;
  }
  if(e.target.id==='resetClock'){S.settings.clockOffset=0;saveSettings();toast('Часы сброшены');return;}
  if(e.target.id==='resetSettings'){S.settings={...clone(DEFAULT_SETTINGS),clockOffset:S.settings.clockOffset||0};saveSettings();toast('Настройки WorldCashbox восстановлены');return;}
});
document.addEventListener('change',e=>{
  const el=e.target;
  if(el.dataset.rule){S.settings.rules={...S.settings.rules,[el.dataset.rule]:el.checked};saveSettings();toast((el.checked?'Включено: ':'Выключено: ')+RULES.find(r=>r.id===el.dataset.rule).t);}
  if(el.dataset.tm!==undefined){const t=clone(team()); const m=t[+el.dataset.tm]; if(el.dataset.k==='active') m.active=el.checked; else m.routing=el.value; S.settings.team=t; saveSettings(); toast(m.name+': '+(el.dataset.k==='active'?(m.active?'активен':'не получает сделки'):ROUTING[m.routing]));}
  if(el.dataset.stageSla){const days=Math.max(0, parseFloat(el.value)||0); S.settings.stageSla={...(S.settings.stageSla||{}), [el.dataset.stageSla]:days}; saveSettings(); toast('Срок этапа сохранён');}
  if(el.id==='escSel'){S.settings.escalation=el.value; saveSettings(); toast('Эскалации: '+el.value);}
  if(el.id==='gAuto'){S.settings.autopilot=el.checked;saveSettings();}
  if(el.dataset.s){S.settings[el.dataset.s]=el.dataset.s==='handoffBudget'?(parseBudget(el.value)||0):el.value;saveSettings();toast('Настройки агента сохранены');}
  if(el.dataset.gt){const [lid,tid]=el.dataset.gt.split('|');const l=clone(S.leads.find(x=>x.id===lid));const t=l.tasks.find(t=>t.id===tid);t.done=el.checked;addLog(l,(t.done?'Выполнена':'Возобновлена')+' задача: '+t.title,'Менеджер');saveLead(l);}
});
function route(){
  const h = window.__deskCrmView || (location.hash||'').slice(1);
  S.view = allowedView(h);
  render();
}
window.__deskCrmSetView = function(view){
  window.__deskCrmView = view;
  if(typeof S === 'undefined') return;
  const next = allowedView(view);
  if(S.view!==next || (crmRoot() && crmRoot().querySelector('#content') && !crmRoot().querySelector('#content').innerHTML)){
    S.view = next;
    if(crmRoot() && crmRoot().querySelector('#content')) render();
  }
};
window.addEventListener('hashchange',route);
setInterval(renderTop,30000);


/* ============================ LOCAL MODE (offline, data never leaves this computer) ============================ */
const LOCAL = !(window.claude && typeof window.claude.use==='function');
const LOCALDATA = {clients:[], catalog:[], meta:{}};

/* ---- IndexedDB store ---- */
const IDB = (()=>{
  let dbp=null;
  function open(){ if(dbp) return dbp; dbp=new Promise((res,rej)=>{ const r=indexedDB.open('worldcashbox_crm',1); r.onupgradeneeded=()=>{const d=r.result; ['leads','settings','bulk'].forEach(n=>{ if(!d.objectStoreNames.contains(n)) d.createObjectStore(n); });}; r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); return dbp; }
  async function tx(store, mode, fn){ const d=await open(); return new Promise((res,rej)=>{ const t=d.transaction(store,mode); const st=t.objectStore(store); let out; Promise.resolve(fn(st)).then(v=>out=v); t.oncomplete=()=>res(out); t.onerror=()=>rej(t.error); }); }
  const put=async(store,key,val,opts)=>{ await tx(store,'readwrite',st=>{st.put(val,key);}); if((!opts || !opts.localOnly) && store==='bulk' && typeof window.__wcbPushBulk==='function') await window.__wcbPushBulk(key,val); };
  const del=(store,key)=>tx(store,'readwrite',st=>{st.delete(key);});
  const clear=(store)=>tx(store,'readwrite',st=>{st.clear();});
  async function getAll(store){ const d=await open(); return new Promise((res,rej)=>{ const t=d.transaction(store,'readonly'); const st=t.objectStore(store); const out={}; const c=st.openCursor(); c.onsuccess=()=>{const cur=c.result; if(cur){ out[cur.key]=cur.value; cur.continue(); } else res(out);}; c.onerror=()=>rej(c.error); }); }
  return {put,del,clear,getAll};
})();

/* ---- adapter with the same surface the CRM uses from the cloud db ---- */
function makeLocalDb(initialLeads, initialSettings){
  const leads=new Map(Object.entries(initialLeads||{})); let settings=initialSettings||null;
  const subsL=[], subsS=[];
  const snapL=()=>({metadata:{fromCache:false,hasPendingWrites:false}, docs:[...leads.entries()].map(([id,d])=>({id,exists:true,data:()=>d}))});
  const snapS=()=>({exists:!!settings, data:()=>settings, metadata:{fromCache:false}});
  const emitL=()=>setTimeout(()=>subsL.forEach(cb=>cb(snapL())),0);
  const emitS=()=>setTimeout(()=>subsS.forEach(cb=>cb(snapS())),0);
  return {
    collection(name){ return {
      doc(id){ return { async set(d){ leads.set(id,d); await IDB.put('leads',id,d); emitL(); }, async delete(){ leads.delete(id); await IDB.del('leads',id); emitL(); } }; },
      onSnapshot(cb){ subsL.push(cb); setTimeout(()=>cb(snapL()),0); return ()=>{}; }
    }; },
    doc(path){ return { async set(d){ settings=d; await IDB.put('settings','main',d); emitS(); }, onSnapshot(cb){ subsS.push(cb); setTimeout(()=>cb(snapS()),0); return ()=>{}; } }; },
    async replaceAll(newLeads, newSettings){ await IDB.clear('leads'); leads.clear(); for(const [id,d] of Object.entries(newLeads||{})){ leads.set(id,d); await IDB.put('leads',id,d); } if(newSettings){ settings=newSettings; await IDB.put('settings','main',newSettings); emitS(); } emitL(); }
  };
}
async function initLocal(){
  try{
    const [L,St,B] = await Promise.all([IDB.getAll('leads'), IDB.getAll('settings'), IDB.getAll('bulk')]);
    if(ownBase()){ LOCALDATA.clients = B.clients||[]; LOCALDATA.catalog = B.catalog||[]; LOCALDATA.meta = B.meta||{}; }
    buildClientIndex();
    return makeLocalDb(L, St.main||null);
  }catch(e){ toast('Локальное хранилище недоступно: '+(e&&e.message||e)); return null; }
}

/* ---- client index & matching ---- */
let CLIENT_BY_PHONE=new Map(), CLIENT_BY_INN=new Map(), CLIENT_BY_NAME=new Map();
const digits10 = s=>String(s||'').replace(/\D/g,'').slice(-10);
const fnormClient = s=>String(s||'').toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/g,' ').trim();
// Имена сами по себе не идентифицируют клиента («Ольга» ≠ Аббасова).
const COMMON_FIRST_NAMES=new Set(['александр','александра','алексей','анастасия','андрей','анна','антон','артём','артем','борис','вадим','валентина','валерий','василий','вера','виктор','виктория','владимир','владислав','галина','георгий','данил','даниил','дарья','денис','дмитрий','евгений','евгения','екатерина','елена','игорь','ирина','кирилл','константин','ксения','лариса','леонид','людмила','максим','марина','мария','михаил','надежда','наталья','никита','николай','олег','ольга','павел','полина','романа','роман','светлана','сергей','софия','софья','тамара','татьяна','тимур','юлия','юрий','яна']);
const STOP_ORG=new Set(['ип','ооо','ао','зао','пао','физлицо','фл','компания','организация']);
function isDistinctToken(t){
  return !!(t && t.length>=4 && !COMMON_FIRST_NAMES.has(t) && !STOP_ORG.has(t));
}
function indexDistinctTokens(blob, i){
  const parts=fnormClient(blob).split(' ').filter(isDistinctToken);
  parts.forEach(t=>{ if(!CLIENT_BY_NAME.has(t)) CLIENT_BY_NAME.set(t,i); });
  // «Далянь Авто» → ещё и «даляньавто» (как в названии чата)
  for(let k=0;k<parts.length-1;k++){
    const joined=parts[k]+parts[k+1];
    if(joined.length>=6 && !CLIENT_BY_NAME.has(joined)) CLIENT_BY_NAME.set(joined,i);
  }
}
function buildClientIndex(){
  CLIENT_BY_PHONE=new Map(); CLIENT_BY_INN=new Map(); CLIENT_BY_NAME=new Map();
  LOCALDATA.clients.forEach((c,i)=>{
    // Несколько клиентов на один телефон — храним массив, выбираем позже по richness/тексту
    const addPhone=(p)=>{
      if(!CLIENT_BY_PHONE.has(p)) CLIENT_BY_PHONE.set(p,[]);
      const arr=CLIENT_BY_PHONE.get(p);
      if(!arr.includes(i)) arr.push(i);
    };
    String(c.phone||'').split(/[,;\n]/).map(digits10).filter(p=>p.length===10).forEach(addPhone);
    (c.contacts||[]).forEach(p=>String(p.phone||'').split(/[,;\n]/).map(digits10).filter(x=>x.length===10).forEach(addPhone));
    const inn=innDigits(c.inn);
    if(inn) CLIENT_BY_INN.set(inn,i);
    const nm=fnormClient(c.name);
    if(nm && !CLIENT_BY_NAME.has(nm)) CLIENT_BY_NAME.set(nm,i);
    indexDistinctTokens(c.name, i);
    indexDistinctTokens(c.director, i);
    (c.contacts||[]).forEach(p=>indexDistinctTokens(p.fio||p.name||'', i));
  });
}
function clientRichness(c){
  if(!c) return 0;
  let s=0;
  const inn=innDigits(c.inn);
  if(inn) s+=120;
  if(c.kassa) s+=25;
  if(c.software) s+=15;
  if(c.edoId||c.edoOp) s+=15;
  if(c.address||c.shopAddress) s+=10;
  if(c.comment) s+=8;
  if((c.contacts||[]).length) s+=8;
  if(c.director && fnormClient(c.director)!==fnormClient(c.name)) s+=5;
  if(c.phone) s+=3;
  return s;
}
function pickRichest(idxs){
  let best=-1, bestScore=-1;
  for(const i of idxs){
    const c=LOCALDATA.clients[i]; if(!c) continue;
    const sc=clientRichness(c);
    if(sc>bestScore){ best=i; bestScore=sc; }
  }
  return best;
}
function leadPhones(l){
  // handle вида bb:… не телефон
  const out=[];
  const p=digits10(l&&l.phone);
  if(p.length===10) out.push(p);
  const h=String((l&&l.handle)||'');
  if(h && !h.includes(':')){
    const hp=digits10(h);
    if(hp.length===10 && !out.includes(hp)) out.push(hp);
  }
  return out;
}
function leadSearchParts(l){
  // Имя сделки, ФИО и название организации. Чужой телефон сам по себе привязку не отменяет.
  const cleaned=String(l.name||'').replace(/[·|/,;]+/g,' ');
  const company=String(l.company||'').replace(/[·|/,;]+/g,' ');
  const parts=fnormClient(cleaned+' '+company).split(' ').filter(t=>t && !STOP_ORG.has(t));
  return {
    inn:innDigits(l.inn),
    phone:l.phone,
    handle:l.handle,
    name:l.name,
    company:l.company||'',
    tokens:parts,
    distinct:parts.filter(isDistinctToken),
    blob:fnormClient((cleaned+' '+company).trim())
  };
}
function clientPhonesSet(c){
  const out=new Set();
  if(!c) return out;
  String(c.phone||'').split(/[,;\n]/).map(digits10).filter(p=>p.length===10).forEach(p=>out.add(p));
  (c.contacts||[]).forEach(x=>String(x.phone||'').split(/[,;\n]/).map(digits10).filter(p=>p.length===10).forEach(p=>out.add(p)));
  return out;
}
function clientLinkOk(l, idx){
  const c=LOCALDATA.clients[idx];
  if(!c||!l) return false;
  const leadInn=innDigits(l.inn);
  const clientInn=innDigits(c.inn);
  if(leadInn && clientInn && leadInn!==clientInn) return false;
  if(leadInn && clientInn && leadInn===clientInn) return true;
  const nameDistinct=fnormClient(l.name||'').split(' ').filter(isDistinctToken);
  const companyDistinct=fnormClient(l.company||'').split(' ').filter(isDistinctToken);
  if(nameDistinct.length){
    const nameSc=textMatchScore(c, {name:l.name, company:'', blob:fnormClient(l.name||''), distinct:nameDistinct});
    if(nameSc>=70) return true;
  }
  if(companyDistinct.length){
    const companySc=textMatchScore(c, {name:'', company:l.company, blob:fnormClient(l.company||''), distinct:companyDistinct});
    if(companySc>=70) return true;
    // В сделке указана организация, а эта карточка ей не соответствует.
    if(!nameDistinct.length) return false;
  }
  const q=leadSearchParts(l);
  const textSc=textMatchScore(c, q);
  // Название, ФИО или организация держат привязку, даже если номер в сделке другой.
  if(textSc>=70) return true;
  // В чате «Жолобова даляньавто», а телефон — у тонкой «Ольги»: телефон один не держит привязку.
  if((q.distinct||[]).length) return false;
  const phones=leadPhones(l);
  if(phones.length){
    const set=clientPhonesSet(c);
    if(phones.some(p=>set.has(p))) return true;
  }
  return false;
}
let clientLinksRepairVer='';
function repairPoisonedClientLinks(from, to){
  if(!LOCALDATA.clients.length || !(S.leads&&S.leads.length)) return 0;
  let fixed=0;
  const dirty=[];
  const start=from|0;
  const end=to==null?S.leads.length:Math.min(S.leads.length, to);
  for(let n=start;n<end;n++){
    const l=S.leads[n];
    if(!l) continue;
    let changed=false;
    const q=leadSearchParts(l);
    // Убрать чужое ФИО/ИНН, записанные прошлым багом
    if(l.company && l.name){
      const nb=fnormClient(l.name), cb=fnormClient(l.company);
      if(nb && cb && nb!==cb){
        const nd=nb.split(' ').filter(isDistinctToken);
        const overlap=nd.some(t=>cb.includes(t)) || cb.split(' ').filter(isDistinctToken).some(t=>nb.includes(t));
        if(nd.length && !overlap){ l.company=''; changed=true; }
      }
    }
    if(l.inn && (q.distinct||[]).length){
      const inn=innDigits(l.inn);
      const idxInn=inn ? CLIENT_BY_INN.get(inn) : undefined;
      if(idxInn!=null && textMatchScore(LOCALDATA.clients[idxInn], q)<70){
        const phones=leadPhones(l);
        const set=clientPhonesSet(LOCALDATA.clients[idxInn]);
        if(!phones.some(p=>set.has(p))){ l.inn=''; changed=true; }
      }
    }
    if(l.clientIdx>=0 && !clientLinkOk(l, l.clientIdx)){
      l.clientIdx=-1; l.clientKey=''; changed=true;
    }
    if(l.clientIdx>=0 && clientLinkOk(l, l.clientIdx)){
      if(changed){ fixed++; dirty.push(l); }
      continue;
    }
    const i=matchClient(l,{fast:false});
    if(i>=0){
      const c=LOCALDATA.clients[i];
      if(l.clientIdx!==i){ l.clientIdx=i; l.clientKey=c.inn||c.name; changed=true; }
      if(!l.company){ l.company=c.name; changed=true; }
      if(c.inn && (!l.inn || clientLinkOk(l, i))){ if(String(l.inn)!==String(c.inn)){ l.inn=String(c.inn); changed=true; } }
    }else if(l.clientIdx>=0){
      l.clientIdx=-1; l.clientKey=''; changed=true;
    }
    if(changed){ fixed++; dirty.push(l); }
  }
  // Только в памяти — массовый saveLeadData снова гонял ответы в MAX на старом API.
  return fixed;
}
function maybeRepairClientLinks(){
  const ver='v6-name-company-other-phone';
  if(clientLinksRepairVer===ver) return;
  if(!LOCALDATA.clients.length || !(S.leads&&S.leads.length)) return;
  // Полный проход по базе блокировал вкладку на секунды, если воронка открыта первой.
  clientLinksRepairVer=ver;
  let cursor=0;
  let fixed=0;
  const step=()=>{
    if(clientLinksRepairVer!==ver) return;
    fixed+=repairPoisonedClientLinks(cursor, cursor+3);
    cursor+=3;
    if(cursor<S.leads.length){
      setTimeout(step, 16);
      return;
    }
    if(fixed) scheduleRender({soft:true});
  };
  setTimeout(step, 700);
}
function clientHay(c){
  const bits=[c.name,c.director,c.comment,c.folder,c.tags];
  (c.contacts||[]).forEach(p=>{ bits.push(p.fio||'', p.name||''); });
  return fnormClient(bits.filter(Boolean).join(' '));
}
function textMatchScore(c, q){
  if(!c||!q) return 0;
  const cName=fnormClient(c.name);
  const cDir=fnormClient(c.director);
  const hay=clientHay(c);
  const hayCompact=hay.replace(/\s+/g,'');
  const ct=new Set(hay.split(' ').filter(t=>t.length>2));
  const distinct=q.distinct||[];
  let score=0;
  const keys=[q.company,q.name,q.blob].map(fnormClient).filter(k=>k && k.length>=3);
  for(const key of keys){
    const keyC=key.replace(/\s+/g,'');
    if(cName===key || cDir===key) score=Math.max(score,100);
    else if(isDistinctToken(key) || keyC.length>=6){
      const keyWords=' '+key+' ', nameWords=' '+cName+' ';
      if(cName.includes(key) || nameWords.includes(keyWords) || keyWords.includes(nameWords) || hay.includes(key) || hayCompact.includes(keyC)) score=Math.max(score,85);
    }
  }
  const hit=distinct.filter(t=>ct.has(t) || hay.includes(t) || hayCompact.includes(t));
  if(hit.length>=2) score=Math.max(score, 80+hit.length*10);
  else if(hit.length===1) score=Math.max(score, hit[0].length>=6 ? 75 : 70);
  return score;
}
function findClientIndex(q, opts){
  if(!LOCALDATA.clients.length || !q) return -1;
  const fuzzy=!(opts&&opts.fast);
  const inn=innDigits(q.inn);
  if(inn && CLIENT_BY_INN.has(inn)) return CLIENT_BY_INN.get(inn);
  // ИНН нет в базе — ищем по названию, ФИО и организации. Телефон может быть другим.

  const phoneHits=[];
  for(const p of leadPhones(q)){
    const arr=CLIENT_BY_PHONE.get(p);
    if(arr) arr.forEach(i=>{ if(!phoneHits.includes(i)) phoneHits.push(i); });
  }

  // Сначала фамилия/компания из имени чата («жолобова», «даляньавто») — не телефон контакта «Ольга».
  const textScores=new Map();
  const bumpText=(i,add)=>{ if(i<0||add<=0) return; textScores.set(i,Math.max(textScores.get(i)||0, add)); };
  const names=[q.company,q.name,q.blob].map(fnormClient).filter(Boolean);
  for(const key of names){
    const compact=key.replace(/\s+/g,'');
    if(isDistinctToken(key) && CLIENT_BY_NAME.has(key)) bumpText(CLIENT_BY_NAME.get(key), 90);
    else if(compact.length>=6 && CLIENT_BY_NAME.has(compact)) bumpText(CLIENT_BY_NAME.get(compact), 90);
    else if(key.length>=8 && CLIENT_BY_NAME.has(key)) bumpText(CLIENT_BY_NAME.get(key), 90);
  }
  for(const t of (q.distinct||[])){
    if(CLIENT_BY_NAME.has(t)) bumpText(CLIENT_BY_NAME.get(t), 80);
  }
  // При фамилии/компании в имени чата всегда ищем по тексту — иначе залипает тонкая «Ольга» по телефону.
  if((q.distinct||[]).length){
    for(let i=0;i<LOCALDATA.clients.length;i++){
      const sc=textMatchScore(LOCALDATA.clients[i], q);
      if(sc>=70) bumpText(i, sc);
    }
  }

  const textHits=[...textScores.keys()].filter(i=>(textScores.get(i)||0)>=70);
  if(textHits.length){
    const both=textHits.filter(i=>phoneHits.includes(i));
    const pool=both.length ? both : textHits;
    let best=pool[0], bestSc=-1;
    for(const i of pool){
      const sc=(textScores.get(i)||0)+clientRichness(LOCALDATA.clients[i]);
      if(sc>bestSc){ best=i; bestSc=sc; }
    }
    const bestInn=innDigits(LOCALDATA.clients[best] && LOCALDATA.clients[best].inn);
    if(inn && bestInn && inn!==bestInn) return -1;
    return best;
  }

  // Нет фамилии/компании в базе → телефон, но только если имя чата не указывает на другого клиента.
  if(phoneHits.length){
    const asLead={name:q.name, phone:q.phone, handle:q.handle, inn:q.inn};
    const ok=phoneHits.filter(i=>clientLinkOk(asLead, i));
    if(ok.length) return pickRichest(ok);
    if((q.distinct||[]).length) return -1;
    return pickRichest(phoneHits);
  }
  return -1;
}
function matchClient(l, opts){
  return findClientIndex(leadSearchParts(l), opts);
}
function teamMemberByName(n){ if(!n) return null; const s=String(n).toLowerCase().replace(/\s+/g,' ').trim(); const sur=s.split(' ')[0]; return team().find(m=>m.active!==false && (m.name.toLowerCase()===s || (sur.length>3 && m.name.toLowerCase().startsWith(sur)))); }
function attachClient(l, opts){
  if(!LOCALDATA.clients.length || !l) return false;
  const force=!!(opts&&opts.force);
  const quiet=!!(opts&&opts.quiet);
  if(!force && l.clientIdx>=0 && clientLinkOk(l, l.clientIdx)) return false;
  if(l.clientIdx>=0 && !clientLinkOk(l, l.clientIdx)){ l.clientIdx=-1; l.clientKey=''; }
  const i=matchClient(l, {fast:quiet && !force}); if(i<0) return false;
  if(!force && l.clientIdx===i) return false;
  const c=LOCALDATA.clients[i]; l.clientIdx=i; l.clientKey=c.inn||c.name;
  if(!l.company && c.name) l.company=c.name; if(!l.phone && c.phone) l.phone=String(c.phone).split(/[,;]/)[0].trim(); if(!l.inn && c.inn) l.inn=String(c.inn);
  if(!l.city && c.address) l.city=c.address; if(!l.decisionMaker && (c.contacts||[]).find(p=>p.pos)){ const p=c.contacts.find(p=>p.pos); l.decisionMaker=p.fio+' ('+p.pos+')'; }
  if(!l.decisionMaker && c.director) l.decisionMaker=c.director+(c.directorPos?' ('+c.directorPos.toLowerCase()+')':'');
  if(!quiet){
  const m=teamMemberByName(c.responsible);
    if(m && !l.owner){ l.owner=m.name; addLog(l,`Клиент найден в базе (${c.name}) → закреплён за ${m.name}`); }
    else addLog(l,`Клиент найден в базе: ${c.name}${c.inn?' (ИНН '+c.inn+')':''}`);
  }
  return true;
}
function openClientCardForLead(leadId){
  const l=S.leads.find(x=>x.id===leadId);
  if(!l){ toast('Сделка не найдена'); return; }
  // Всегда полный поиск: телефон тонкой «Ольги» не должен перекрыть «Далянь Авто» по Жолобовой.
  l.clientIdx=-1; l.clientKey='';
  let idx=matchClient(l, {fast:false});
  if(idx<0) idx=clientIdxForLeadFast(l);
  if(idx<0){
    toast('Клиент не найден в разделе «Клиенты». Укажите ИНН/телефон или заведите карточку в базе.');
    return;
  }
  l.clientIdx=idx;
  const c=LOCALDATA.clients[idx];
  if(c){
    l.company=c.name||l.company||'';
    if(c.inn) l.inn=String(c.inn);
    if(!l.phone && c.phone) l.phone=String(c.phone).split(/[,;]/)[0].trim();
  }
  openClientCard(idx);
}

/* ---- catalog matching for estimates ---- */
const norm = s=>String(s||'').toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/g,' ').trim();
function tokens(s){ return norm(s).split(' ').filter(t=>t.length>1 && !['для','на','мес','шт','и','с','по','в','права','использования','saby','сбис','12'].includes(t)); }
function catalogItemText(c){
  return [c&&c.name, c&&c.sku, c&&c.group, c&&c.type, c&&c.kind, c&&c.barcode].filter(Boolean).join(' ');
}
function catalogStockLabel(c){
  if(!c || c.stock===undefined || c.stock===null || c.stock==='') return 'остаток не указан';
  const n=Number(c.stock);
  if(!Number.isFinite(n)) return 'остаток '+c.stock;
  return n>0 ? ('в наличии '+n) : 'нет на складе';
}
function catalogSearch(q, limit){
  const qt=tokens(q); if(!qt.length) return LOCALDATA.catalog.slice(0,limit||50).map((c,i)=>({c,i,score:0}));
  const out=[];
  LOCALDATA.catalog.forEach((c,i)=>{ const n=' '+norm(catalogItemText(c))+' '; let sc=0; qt.forEach(t=>{ if(n.includes(' '+t+' ')) sc+=2; else if(n.includes(t)) sc+=1; }); if(sc>0) out.push({c,i,score:sc/ (qt.length*2)}); });
  return out.sort((a,b)=>b.score-a.score || (a.c.name.length-b.c.name.length)).slice(0,limit||50);
}
function clientContactsHtml(c){
  const rows=(c&&c.contacts||[]).filter(p=>p && (p.fio||p.pos||p.phone||p.email));
  if(rows.length){
    return rows.slice(0,4).map(p=>`${esc(p.fio||'Контакт')}${p.pos?' · '+esc(p.pos):''}${p.phone?' · '+esc(p.phone):''}${p.email?' · '+esc(p.email):''}`).join('<br>')+'<br>';
  }
  return c&&c.phone?`Тел.: ${esc(c.phone)}<br>`:'';
}
function clientContactSeed(c){
  const rows=Array.isArray(c&&c.contacts)?c.contacts.filter(Boolean).map(p=>({fio:p.fio||p.name||'', pos:p.pos||'', phone:p.phone||'', email:p.email||'', msg:p.msg||''})):[];
  if(rows.length) return rows;
  const phones=String((c&&c.phone)||'').split(/[,;\n]/).map(s=>s.trim()).filter(Boolean);
  if(phones.length) return phones.map(phone=>({fio:'', pos:'', phone, email:'', msg:''}));
  return [];
}
function priceFromCatalog(items){
  if(!LOCALDATA.catalog.length) return items;
  return items.map(it=>{ if(it.price) return it; const best=catalogSearch(it.name,1)[0]; if(best && best.score>=0.5 && best.c.price){ return {...it, name:best.c.name, price:Number(best.c.price)||0, sku:best.c.sku||'', fromCatalog:true}; } return it; });
}

/* ---- offline XLSX / CSV reader (no libraries, no network) ---- */
async function readTable(file){
  const name=file.name.toLowerCase();
  if(name.endsWith('.csv')||name.endsWith('.txt')) return parseCsv(await file.text());
  if(name.endsWith('.xls')) throw new Error('Старый формат .xls не поддерживается — выгрузите из Saby в XLSX или CSV');
  return readXlsx(new Uint8Array(await file.arrayBuffer()));
}
function parseCsv(text){
  const first=text.split('\n')[0]; const sep=(first.match(/;/g)||[]).length>=(first.match(/,/g)||[]).length?';':(first.includes('\t')?'\t':',');
  const rows=[]; let row=[], cell='', q=false;
  for(let i=0;i<text.length;i++){ const ch=text[i];
    if(q){ if(ch==='"'){ if(text[i+1]==='"'){cell+='"';i++;} else q=false; } else cell+=ch; }
    else if(ch==='"') q=true; else if(ch===sep){ row.push(cell); cell=''; } else if(ch==='\n'){ row.push(cell.replace(/\r$/,'')); rows.push(row); row=[]; cell=''; } else cell+=ch; }
  if(cell||row.length){ row.push(cell); rows.push(row); }
  return rows;
}
async function readXlsx(buf){
  const dv=new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd=-1; for(let i=buf.length-22;i>=Math.max(0,buf.length-65600);i--){ if(dv.getUint32(i,true)===0x06054b50){eocd=i;break;} }
  if(eocd<0) throw new Error('Файл не похож на XLSX');
  const count=dv.getUint16(eocd+10,true); let p=dv.getUint32(eocd+16,true); const files={}; const td=new TextDecoder();
  for(let k=0;k<count;k++){ const method=dv.getUint16(p+10,true), csize=dv.getUint32(p+20,true), nlen=dv.getUint16(p+28,true), elen=dv.getUint16(p+30,true), clen=dv.getUint16(p+32,true), off=dv.getUint32(p+42,true); files[td.decode(buf.subarray(p+46,p+46+nlen))]={method,csize,off}; p+=46+nlen+elen+clen; }
  async function get(n){ const f=files[n]; if(!f) return null; const ln=dv.getUint16(f.off+26,true), le=dv.getUint16(f.off+28,true); const s=f.off+30+ln+le; const data=buf.subarray(s,s+f.csize); if(f.method===0) return td.decode(data); const out=await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer(); return td.decode(out); }
  const xml = s=>new DOMParser().parseFromString(s,'application/xml');
  const ssx = await get('xl/sharedStrings.xml'); const shared=[];
  if(ssx){ const d=xml(ssx); d.querySelectorAll('si').forEach(si=>{ let t=''; si.querySelectorAll('t').forEach(x=>t+=x.textContent); shared.push(t); }); }
  let sheetPath='xl/worksheets/sheet1.xml';
  try{ const wb=xml(await get('xl/workbook.xml')); const first=wb.querySelector('sheet'); const rid=first&&(first.getAttribute('r:id')||first.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id')); const rels=xml(await get('xl/_rels/workbook.xml.rels')); const rel=[...rels.querySelectorAll('Relationship')].find(r=>r.getAttribute('Id')===rid); if(rel){ let t=rel.getAttribute('Target'); t=t.replace(/^\//,''); sheetPath=t.startsWith('xl/')?t:'xl/'+t; } }catch(e){}
  const sx=await get(sheetPath) || await get(Object.keys(files).find(n=>/^xl\/worksheets\/sheet\d+\.xml$/.test(n)));
  if(!sx) throw new Error('В файле не найден лист');
  const d=xml(sx); const rows=[];
  const colIdx = r=>{ const m=String(r||'').match(/^[A-Z]+/); if(!m) return -1; let n=0; for(const ch of m[0]) n=n*26+(ch.charCodeAt(0)-64); return n-1; };
  d.querySelectorAll('sheetData > row').forEach(rw=>{ const arr=[]; let auto=0; rw.querySelectorAll(':scope > c').forEach(c=>{ let ci=colIdx(c.getAttribute('r')); if(ci<0) ci=auto; auto=ci+1; const t=c.getAttribute('t'); let v=''; if(t==='s'){ const x=c.querySelector('v'); v=x?(shared[+x.textContent]||''):''; } else if(t==='inlineStr'){ c.querySelectorAll('is t').forEach(x=>v+=x.textContent); } else { const x=c.querySelector('v'); v=x?x.textContent:''; } arr[ci]=v; }); for(let i=0;i<arr.length;i++) if(arr[i]===undefined) arr[i]=''; rows.push(arr); });
  return rows;
}

/* ---- column mapping ---- */
const MAP_CLIENTS = {name:['наименование','название','компания','контрагент','организация','клиент','фио'], inn:['инн'], kpp:['кпп'], phone:['телефон'], email:['email','e-mail','почта','эл. почта'], address:['адрес','регион','город','местонахождение'], responsible:['ответственн','менеджер','куратор'], folder:['папка','группа','тип','категория','статус'], tags:['тег','метк'], last:['последн','дата','событие'], comment:['комментар','примечан','описание','заметк']};
const MAP_CATALOG = {name:['наименование','название','номенклатура','товар','позиция','услуга'], sku:['артикул','код товара','код'], price:['цена продажи','розничн','цена','стоимость','прайс'], unit:['ед. изм','ед.изм','единиц','ед'], stock:['остаток','в наличии','кол-во','количество'], group:['раздел','группа','папка','категория','код раздела'], barcode:['штрихкод','штрих-код','ean']};
const MAP_LABELS = {fax:'Факс',contacts:'Контактные лица',social:'Соцсети',webAt:'Найдено в интернете',webSource:'Источники',director:'Руководитель (ФИО)',directorPos:'Должность',messengers:'Мессенджеры',site:'Сайт',edoId:'Идентификатор ЭДО',edoOp:'Оператор ЭДО',okved:'Основной ОКВЭД',kpp2:'КПП',kassa:'Онлайн-касса',software:'Программное обеспечение',devices:'Принтер этикеток, сканер, весы',ofd:'ОФД',acquiring:'Эквайринг',supportContract:'Договор тех. сопровождения',egais:'ЕГАИС',shopAddress:'Адрес торговой точки',name:'Название',inn:'ИНН',kpp:'КПП',phone:'Телефон',email:'Email',address:'Адрес / регион',responsible:'Ответственный',folder:'Папка / тип',tags:'Теги',last:'Последнее событие',comment:'Комментарий',sku:'Артикул / код',price:'Цена',unit:'Ед. изм.',stock:'Остаток',group:'Группа',barcode:'Штрихкод'};
function detectHeader(rows, map){
  let best={row:0,score:-1};
  for(let r=0;r<Math.min(15,rows.length);r++){ const h=rows[r].map(x=>norm(x)); let sc=0; Object.values(map).forEach(keys=>{ if(h.some(c=>keys.some(k=>c.startsWith(norm(k))||c.includes(norm(k))))) sc++; }); if(sc>best.score) best={row:r,score:sc}; }
  const header=rows[best.row].map(x=>String(x||'').trim()); const mapping={}; const used=new Set();
  const pick=(k,mode)=>header.findIndex((h,ix)=>!used.has(ix) && (mode===0?norm(h)===norm(k):mode===1?norm(h).startsWith(norm(k)):(' '+norm(h)+' ').includes(' '+norm(k))));
  Object.entries(map).forEach(([f,keys])=>{ for(const mode of [0,1,2]){ let found=-1; for(const k of keys){ const i=pick(k,mode); if(i>=0){ found=i; break; } } if(found>=0){ mapping[f]=found; used.add(found); return; } } });
  return {headerRow:best.row, header, mapping};
}
const EDO_OPS = {'2BE':'Saby (Тензор)','2BM':'Диадок (Контур)','2AE':'Астрал (Калуга Астрал)'};
function edoOperator(ids){ const out=new Set(); String(ids||'').split(/[\s,;]+/).forEach(id=>{ const m=id.trim().toUpperCase().match(/^([0-9][A-Z0-9]{2})-/); if(m) out.add(EDO_OPS[m[1]]||('оператор '+m[1])); }); return [...out].join(', '); }
function clientExtras(det){
  const H=det.header.map(h=>fnorm(h)); const idx=re=>H.map((h,i)=>re.test(h)?i:-1).filter(i=>i>=0); const one=re=>idx(re)[0];
  return { phones:idx(/телефон/), emails:idx(/почта|e ?mail/), dirF:one(/^фамилия руководител/), dirI:one(/^имя руководител/), dirO:one(/^отчество руководител/), edo:idx(/эдо/), msg:idx(/^(telegram|max|whatsapp|viber|skype)$/), soc:idx(/^(вконтакте|одноклассники|facebook|twitter|linkedin|instagram)$/), fF:one(/^фамилия$/), fI:one(/^имя$/), fO:one(/^отчество$/), fax:one(/^факс/), site:one(/^сайт/), okved:one(/оквэд/), fact:one(/фактическ/),
    kassa:one(/онлайн касс/), software:one(/^пр[оa]?г?р?а?м+н/), devices:one(/принтер этикеток/), ofd:one(/^офд$/), acquiring:one(/эквайринг/), supportContract:one(/договор тех/), egais:one(/^егаис$/), shopAddress:one(/адрес торговой/) };
}
function rowsToObjects(rows, det, map){
  const out=[]; const isCat = map===MAP_CATALOG; let curGroup='';
  const skipRe = /^(архив|тест)/i;
  for(let r=det.headerRow+1;r<rows.length;r++){ const row=rows[r]; if(!row || !row.some(x=>String(x).trim())) continue; const o={}; Object.keys(map).forEach(f=>{ const i=det.mapping[f]; if(i!==undefined && i!=='' && i>=0) o[f]=String(row[i]==null?'':row[i]).trim(); });
    if(!o.name && isCat) continue;
    if(!isCat){
      const X=det.extras||(det.extras=clientExtras(det)); const cell=i=>(i===undefined||i<0)?'':String(row[i]==null?'':row[i]).trim();
      const uniq=arr=>[...new Set(arr.flatMap(v=>String(v).split(/[,;\n]+/)).map(v=>v.trim()).filter(Boolean))];
      const ph=uniq(X.phones.map(cell)); if(ph.length) o.phone=ph.join(', ');
      const em=uniq(X.emails.map(cell)); if(em.length) o.email=em.join(', ');
      const dir=[cell(X.dirF),cell(X.dirI),cell(X.dirO)].filter(Boolean).join(' '); if(dir){ o.director=dir; o.directorPos='Руководитель'; }
      else if(/^ип\b|,\s*ип$|\bип$/i.test(o.name||'')){ o.director=String(o.name).replace(/(^ИП\s+|,\s*ИП$|\s+ИП$)/i,'').trim(); o.directorPos='Индивидуальный предприниматель'; }
      const ed=uniq(X.edo.map(cell)); if(ed.length){ o.edoId=ed.join(', '); o.edoOp=edoOperator(o.edoId); }
      const ms=X.msg.map(i=>cell(i)?(det.header[i]+': '+cell(i)):'').filter(Boolean); if(ms.length) o.messengers=ms.join('; ');
      const so=X.soc.map(i=>cell(i)?(det.header[i]+': '+cell(i)):'').filter(Boolean); if(so.length) o.social=so.join('; ');
      if(!o.director){ const fio=[cell(X.fF),cell(X.fI),cell(X.fO)].filter(Boolean).join(' '); if(fio){ o.director=fio; o.directorPos=/\bип\b/i.test(o.name||'')?'Индивидуальный предприниматель':'Физическое лицо'; } }
      if(cell(X.fax)) o.fax=cell(X.fax);
      if(!X.usedSet){ X.usedSet=new Set([...Object.values(det.mapping),...X.phones,...X.emails,...X.edo,...X.msg,...X.soc,X.dirF,X.dirI,X.dirO,X.site,X.okved,X.fact,X.kassa,X.software,X.devices,X.ofd,X.acquiring,X.supportContract,X.egais,X.shopAddress,X.fF,X.fI,X.fO,X.fax].filter(i=>i!==undefined&&i>=0)); }
      const ex={}; det.header.forEach((h,i)=>{ if(!X.usedSet.has(i) && h && cell(i)) ex[h]=cell(i); }); if(Object.keys(ex).length) o.extra=ex;
      ['site','okved','kassa','software','devices','ofd','acquiring','supportContract','egais','shopAddress'].forEach(k=>{ const v=cell(X[k]); if(v) o[k]=v; });
      if(!o.address && cell(X.fact)) o.address=cell(X.fact);
      if(!o.name){ // строка-продолжение: доп. телефоны/почта той же компании
        const last=out[out.length-1]; if(!last) continue;
        ['phone','email','edoId','messengers'].forEach(k=>{ if(o[k]) last[k]=[...new Set([...(last[k]?String(last[k]).split(/,\s*|;\s*/):[]), ...String(o[k]).split(/,\s*|;\s*/)])].filter(Boolean).join(k==='messengers'?'; ':', '); });
        if(o.edoId) last.edoOp=edoOperator(last.edoId); if(!last.director && o.director){ last.director=o.director; last.directorPos=o.directorPos; }
        continue;
      }
    }
    if(isCat){
      const filled=['price','sku','unit','stock','barcode'].some(f=>det.mapping[f]!==undefined && o[f]);
      if(!filled){ curGroup=o.name; continue; }            // строка-раздел каталога
      if(!o.group && curGroup) o.group=curGroup;
      if(IMPORT_SKIP_ARCHIVE && (skipRe.test(o.group||'') || skipRe.test(o.name))) continue;
    } if(o.price!==undefined) o.price=Number(String(o.price).replace(/\s/g,'').replace(',','.'))||0; if(o.stock!==undefined) o.stock=Number(String(o.stock).replace(/\s/g,'').replace(',','.'))||0; out.push(o); }
  return out;
}

/* ---- import modal ---- */
let IMPORT_STATE=null; let IMPORT_SKIP_ARCHIVE=true;
function sabySyncModal(){
  if(!LOCAL || !ownBase()){ toast('Синхронизация Saby доступна только в CRM WorldCashBox'); return; }
  openModal(`<h2>Импорт и синхронизация из выгрузки Saby</h2>
    <div class="banner info" style="margin-bottom:10px">Файл сначала проверяется. Существующие карточки не удаляются, сделки не меняются. Строки без однозначного ИНН/КПП или внешнего ID будут пропущены.</div>
    <input type="file" id="syncFile" accept=".xlsx,.xlsm" class="btn" style="width:100%">
    <div id="syncBody" class="small" style="margin-top:10px"></div>
    <div class="mrow"><button class="btn" id="mNo">Отмена</button><button class="btn pri" id="syncGo" disabled>Применить безопасные строки</button></div>`);
  $('#mNo').onclick=closeModal;
  let selected=null, preview=null;
  const auth=platformAuth();
  const call=async(path, apply)=>{
    if(!selected) return null;
    const form=new FormData(); form.append('file',selected,selected.name);
    if(apply) path += '?allow_partial=true';
    const response=await deskFetch(path,{method:'POST',body:form});
    const data=await response.json().catch(()=>({}));
    if(!response.ok){ const detail=data.detail; throw new Error(typeof detail==='string'?detail:(detail&&detail.message)||('Ошибка '+response.status)); }
    return data;
  };
  $('#syncFile').onchange=async e=>{
    selected=e.target.files[0]||null; preview=null; $('#syncGo').disabled=true;
    if(!selected) return;
    $('#syncBody').innerHTML='<span class="busy">Проверяю выгрузку и сопоставляю клиентов…</span>';
    try{
      preview=await call('/api/v1/desk/crm/sync/preview-file',false);
      const p=preview||{};
      $('#syncBody').innerHTML=`Файл: <b>${esc(selected.name)}</b><br>Строк: <b>${p.incoming||0}</b> · совпадут: <b>${p.matched||0}</b> · добавятся: <b>${p.new||0}</b> · неоднозначные: <b>${p.ambiguous||0}</b> · без идентификатора: <b>${p.unidentified||0}</b><br><span class="muted">Неоднозначные и строки без идентификатора останутся без изменений.</span>`;
      $('#syncGo').disabled=!(p.matched||p.new);
    }catch(err){ $('#syncBody').innerHTML=`<span style="color:var(--bad)">${esc(err.message||err)}</span>`; }
  };
  $('#syncGo').onclick=async()=>{
    if(!preview||!selected) return;
    $('#syncGo').disabled=true; $('#syncBody').innerHTML+='<br><span class="busy">Сохраняю синхронизацию…</span>';
    try{
      const result=await call('/api/v1/desk/crm/sync/apply-file',true);
      closeModal();
      await hydrateBulk(auth);
      render();
      const s=result.summary||{};
      toast(`Синхронизация завершена: совпало ${s.matched||0}, добавлено ${s.new||0}, пропущено ${(s.ambiguous||0)+(s.unidentified||0)}`);
    }catch(err){ $('#syncGo').disabled=false; $('#syncBody').innerHTML=`<span style="color:var(--bad)">${esc(err.message||err)}</span>`; }
  };
}
function importModal(kind){
  if(!LOCAL){ toast('Импорт доступен только в локальной версии CRM'); return; }
  const map = kind==='clients'?MAP_CLIENTS:MAP_CATALOG;
  openModal(`<h2>Импорт ${kind==='clients'?'клиентской базы':'каталога (номенклатуры)'} из Saby</h2>
  <div class="banner info" style="margin-bottom:10px">Файл читается в браузере, затем база сохраняется в CRM офиса и видна всем сотрудникам.</div>
  <div class="small muted" style="margin-bottom:8px">${kind==='clients'?'Saby → Компании → папка «Клиенты» → «Выгрузить» → «Колонки по шаблону» → «CRM контакты». В выгрузке будут телефоны, почта, руководитель, ЭДО и поля кассы.':'Saby → каталог товаров и услуг → «Выгрузить» → XLSX (или CSV). Нужны колонки: наименование и цена, по возможности артикул, единица, остаток, группа.'}</div>
  <input type="file" id="impFile" accept=".xlsx,.csv,.txt" class="btn" style="width:100%">
  <div id="impBody" style="margin-top:10px"></div>
  <div class="mrow"><button class="btn" id="mNo">Отмена</button><button class="btn pri" id="impGo" disabled>Импортировать</button></div>`);
  $('#mNo').onclick=closeModal;
  $('#impFile').onchange=async e=>{
    const f=e.target.files[0]; if(!f) return; $('#impBody').innerHTML='<div class="small muted busy">Читаю файл…</div>';
    try{
      const rows=await readTable(f); const det=detectHeader(rows,map);
      IMPORT_STATE={kind,rows,det,map,fileName:f.name,fileDate:f.lastModified,fileSize:f.size};
      renderImportMapping();
    }catch(err){ $('#impBody').innerHTML=`<div class="banner">Не удалось прочитать файл: ${esc(err.message||err)}</div>`; }
  };
  $('#impGo').onclick=doImport;
}
function columnStats(rows, det){
  return det.header.map((h,i)=>{ let n=0; for(let r=det.headerRow+1;r<rows.length;r++){ const v=rows[r]&&rows[r][i]; if(v!=null&&String(v).trim()) n++; } return {h:h||('Колонка '+(i+1)), n}; });
}
const CONTACT_RE=/телефон|почта|mail|руководител|эдо|telegram|max|whatsapp|сайт/i;
function statsTable(stats, total){
  const contact=stats.filter(s=>CONTACT_RE.test(s.h)), other=stats.filter(s=>!CONTACT_RE.test(s.h));
  const row=s=>`<tr><td class="small">${esc(s.h)}</td><td class="num small" style="${s.n?'':'color:var(--bad)'}">${s.n.toLocaleString('ru-RU')}${total?' <span class="muted">('+Math.round(s.n/total*100)+'%)</span>':''}</td></tr>`;
  return `<table><tr><th>Колонка в файле</th><th class="num">Заполнено</th></tr>${contact.length?`<tr><td colspan="2" class="small"><b>Контакты</b></td></tr>${contact.map(row).join('')}`:`<tr><td colspan="2" class="small" style="color:var(--bad)"><b>В файле нет колонок с телефоном, почтой, руководителем или ЭДО.</b> Скорее всего, это старая выгрузка без шаблона «CRM контакты».</td></tr>`}<tr><td colspan="2" class="small"><b>Остальные</b></td></tr>${other.map(row).join('')}</table>`;
}
function renderImportMapping(){
  const {rows,det,map,kind}=IMPORT_STATE;
  const opts=sel=>`<option value="">— нет —</option>`+det.header.map((h,i)=>`<option value="${i}" ${String(sel)===String(i)?'selected':''}>${esc(h||'Колонка '+(i+1))}</option>`).join('');
  const objs=rowsToObjects(rows,det,map);
  const stats=columnStats(rows,det); IMPORT_STATE.stats=stats;
  const total=rows.length-det.headerRow-1;
  $('#impBody').innerHTML = `<div class="small" style="margin-bottom:6px">Файл: <b>${esc(IMPORT_STATE.fileName)}</b>${IMPORT_STATE.fileDate?' · изменён '+fmtT(IMPORT_STATE.fileDate):''} · ${Math.round((IMPORT_STATE.fileSize||0)/1024)} КБ</div>
   <details ${kind==='clients'?'open':''} style="margin-bottom:8px"><summary class="small" style="cursor:pointer"><b>Колонки в файле и их заполненность</b> (только названия и цифры)</summary><div style="max-height:220px;overflow:auto;margin-top:6px">${statsTable(stats,total)}</div></details>
   <div class="small" style="margin-bottom:6px">Строк в файле: <b>${rows.length-det.headerRow-1}</b> · будет загружено: <b>${objs.length}</b>. Проверьте соответствие колонок:</div>
   <div class="grid2">${Object.keys(map).map(f=>`<div class="fld"><label>${MAP_LABELS[f]}${f==='name'?' *':''}</label><select data-imp="${f}">${opts(det.mapping[f])}</select></div>`).join('')}</div>
   <div class="small muted" style="margin:8px 0 4px">Первые строки (видны только вам):</div>
   <div style="max-height:160px;overflow:auto;border:1px solid var(--line);border-radius:8px"><table>${objs.slice(0,5).map(o=>`<tr>${Object.keys(map).filter(f=>det.mapping[f]!==undefined).map(f=>`<td class="small">${esc(o[f]||'')}</td>`).join('')}</tr>`).join('')}</table></div>
   ${kind==='catalog'?`<label class="small" style="display:flex;gap:6px;align-items:center;margin-top:8px"><input type="checkbox" id="impSkip" ${IMPORT_SKIP_ARCHIVE?'checked':''}> Не загружать разделы «АРХИВ» и «ТЕСТ»</label>`:''}
   <div class="small muted" style="margin-top:6px">Импорт заменит текущий ${kind==='clients'?'список клиентов':'каталог'} в CRM. Сделки не затрагиваются.</div>`;
  crmRoot().querySelectorAll('[data-imp]').forEach(s=>s.onchange=()=>{ const v=s.value; if(v==='') delete IMPORT_STATE.det.mapping[s.dataset.imp]; else IMPORT_STATE.det.mapping[s.dataset.imp]=+v; renderImportMapping(); });
  const sk=byId('impSkip'); if(sk) sk.onchange=()=>{ IMPORT_SKIP_ARCHIVE=sk.checked; renderImportMapping(); };
  $('#impGo').disabled = !objs.length;
}
async function doImport(){
  const {rows,det,map,kind,fileName}=IMPORT_STATE; const objs=rowsToObjects(rows,det,map);
  if(!objs.length){ toast('В файле не нашлось строк для загрузки'); return; }
  LOCALDATA[kind]=objs; LOCALDATA.meta={...LOCALDATA.meta,[kind]:{file:fileName,fileDate:IMPORT_STATE.fileDate||null,count:objs.length,at:Date.now(),stats:IMPORT_STATE.stats||[],total:rows.length-det.headerRow-1}};
  const prefix=kind==='clients'?'cl_':'cat_';
  Object.keys(F).filter(k=>k.startsWith(prefix)).forEach(k=>setF(k,''));
  if(kind==='clients'){ CL_PAGE=0; buildClientIndex(); } else CAT_PAGE=0;
  IMPORT_STATE=null; closeModal();
  const nextView = kind==='clients'?'clients':'catalog';
  S.view=nextView; window.__deskCrmView=nextView;
  if(crmRoot() && crmRoot().querySelector('#content')) render();
  if(window.__deskCrmGo) window.__deskCrmGo(nextView);
  try{ await IDB.put('bulk',kind,objs,{localOnly:true}); await IDB.put('bulk','meta',LOCALDATA.meta,{localOnly:true}); }
  catch(e){}
  let serverErr=null;
  try{
    if(typeof window.__wcbPushBulk==='function'){
      S.clientsSync='saving'; render();
      await window.__wcbPushBulk(kind, objs);
      await window.__wcbPushBulk('meta', LOCALDATA.meta);
      S.clientsSync='saved';
    }
  }catch(e){ serverErr=e; S.clientsSync='local'; }
  if(serverErr){ render(); toast('Список на экране, но CRM не сохранила файл: '+(serverErr.message||serverErr)); return; }
  render();
  if(kind==='clients'){ let n=0; for(const l of S.leads.slice()){ const x=clone(l); if(attachClient(x)){ saveLead(x); n++; } } toast(`Загружено клиентов: ${objs.length}${n?` · привязано к сделкам: ${n}`:''}`); }
  else toast(`Загружено позиций каталога: ${objs.length}`);
}

/* ---- backup ---- */
function downloadBlob(name, text){ const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([text],{type:'application/json'})); a.download=name; document.body.appendChild(a); a.click(); setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},1000); }
async function backupExport(){
  const data={version:1, exportedAt:new Date().toISOString(), leads:Object.fromEntries(S.leads.map(l=>{const d={...l}; delete d.id; return [l.id,d];})), settings:S.settings, clients:LOCALDATA.clients, catalog:LOCALDATA.catalog, meta:LOCALDATA.meta};
  downloadBlob('worldcashbox-crm-backup-'+new Date().toISOString().slice(0,10)+'.json', JSON.stringify(data));
  toast('Резервная копия сохранена в «Загрузки». Храните её только у себя.');
}
function backupImport(){
  openModal(`<h2>Восстановление из резервной копии</h2><div class="small muted" style="margin-bottom:8px">Выберите файл worldcashbox-crm-backup-….json. Все текущие данные CRM на этом компьютере будут заменены.</div><input type="file" id="bkFile" accept=".json" class="btn" style="width:100%"><div class="mrow"><button class="btn" id="mNo">Отмена</button></div>`);
  $('#mNo').onclick=closeModal;
  $('#bkFile').onchange=async e=>{ const f=e.target.files[0]; if(!f) return; try{ const d=JSON.parse(await f.text()); LOCALDATA.clients=d.clients||[]; LOCALDATA.catalog=d.catalog||[]; LOCALDATA.meta=d.meta||{}; await IDB.put('bulk','clients',LOCALDATA.clients); await IDB.put('bulk','catalog',LOCALDATA.catalog); await IDB.put('bulk','meta',LOCALDATA.meta); buildClientIndex(); await S.db.replaceAll(d.leads||{}, d.settings||null); closeModal(); toast('Данные восстановлены'); }catch(err){ toast('Не удалось восстановить: '+(err.message||err)); } };
}

/* ---- contact persons import (Saby → Контактные лица) ---- */
function contactsModal(){
  if(!LOCALDATA.clients.length){ toast('Сначала загрузите клиентов'); return; }
  openModal(`<h2>Импорт контактных лиц из Saby</h2><div class="banner info" style="margin-bottom:10px">Файл читается только в этом браузере.</div><div class="small muted" style="margin-bottom:8px">Saby → Бизнес → Клиенты → вкладка «Контактные лица» → «Выгрузить» → XLSX. Контакты привяжутся к клиентам по ИНН компании, а если ИНН нет — по названию.</div><input type="file" id="ctFile" accept=".xlsx,.csv" class="btn" style="width:100%"><div id="ctBody" class="small" style="margin-top:8px"></div><div class="mrow"><button class="btn" id="mNo">Закрыть</button><button class="btn pri" id="ctGo" disabled>Импортировать</button></div>`);
  $('#mNo').onclick=closeModal; let st=null;
  $('#ctFile').onchange=async e=>{ const f=e.target.files[0]; if(!f) return; $('#ctBody').innerHTML='<span class="busy">Читаю файл…</span>'; try{
    const rows=await readTable(f);
    let hr=0,best=-1; for(let r=0;r<Math.min(15,rows.length);r++){ const sc=rows[r].filter(h=>/фио|телефон|почта|должност|компан|организац|инн|клиент/i.test(String(h||''))).length; if(sc>best){best=sc;hr=r;} }
    const H=rows[hr].map(h=>String(h||'').trim()), Hn=H.map(h=>fnorm(h)); const one=re=>Hn.findIndex(h=>re.test(h)); const all=re=>Hn.map((h,i)=>re.test(h)?i:-1).filter(i=>i>=0);
    const ci={fio:one(/^(фио|название фио|контактное лицо|контакт|имя)$/), fam:one(/^фамилия$/), nm:one(/^имя$/), ot:one(/^отчество$/), pos:one(/должност/), comp:one(/компани|организац|клиент|контрагент|место работы/), inn:one(/инн/), phones:all(/телефон/), emails:all(/почта|mail/), msg:all(/^(telegram|max|whatsapp|viber|skype)$/), note:one(/примечан|коммент/)};
    st={rows,hr,H,ci};
    const stats=columnStats(rows,{header:H,headerRow:hr});
    $('#ctBody').innerHTML=`Файл: <b>${esc(f.name)}</b> · строк: ${rows.length-hr-1}<br>ФИО: <b>${ci.fio>=0?esc(H[ci.fio]):ci.fam>=0?'Фамилия+Имя+Отчество':'не найдено'}</b> · компания: <b>${ci.comp>=0?esc(H[ci.comp]):'не найдено'}</b> · ИНН: <b>${ci.inn>=0?esc(H[ci.inn]):'не найдено'}</b> · должность: <b>${ci.pos>=0?esc(H[ci.pos]):'—'}</b> · телефонов: ${ci.phones.length} кол. · email: ${ci.emails.length} кол.<details style="margin-top:6px"><summary style="cursor:pointer">Колонки и заполненность</summary><div style="max-height:200px;overflow:auto">${statsTable(stats,rows.length-hr-1)}</div></details>`;
    $('#ctGo').disabled = (ci.comp<0 && ci.inn<0);
  }catch(err){ $('#ctBody').innerHTML=`<span style="color:var(--bad)">Не удалось прочитать: ${esc(err.message||err)}</span>`; } };
  $('#ctGo').onclick=async()=>{ if(!st) return; const {rows,hr,H,ci}=st; const cell=(row,i)=>(i===undefined||i<0)?'':String(row[i]==null?'':row[i]).trim();
    const byName=new Map(); LOCALDATA.clients.forEach((c,i)=>byName.set(fnorm(c.name),i));
    LOCALDATA.clients.forEach(c=>{ c.contacts=[]; });
    let linked=0, orphan=0;
    for(let r=hr+1;r<rows.length;r++){ const row=rows[r]; if(!row||!row.some(x=>String(x||'').trim())) continue;
      let idx; const inn=cell(row,ci.inn).replace(/\D/g,''); if(inn && CLIENT_BY_INN.has(inn)) idx=CLIENT_BY_INN.get(inn); if(idx===undefined && ci.comp>=0) idx=byName.get(fnorm(cell(row,ci.comp)));
      if(idx===undefined){ orphan++; continue; }
      const fio=(ci.fio>=0?cell(row,ci.fio):[cell(row,ci.fam),cell(row,ci.nm),cell(row,ci.ot)].filter(Boolean).join(' ')).replace(/^[.\-?\s]+$/,'');
      const ph=[...new Set(ci.phones.map(i=>cell(row,i)).flatMap(v=>v.split(/[,;\n]+/)).map(v=>v.trim()).filter(Boolean))];
      const em=[...new Set(ci.emails.map(i=>cell(row,i)).flatMap(v=>v.split(/[,;\n]+/)).map(v=>v.trim()).filter(Boolean))];
      const ms=ci.msg.map(i=>cell(row,i)?H[i]+': '+cell(row,i):'').filter(Boolean);
      const p={fio:fio||'(без ФИО)', pos:cell(row,ci.pos), phone:ph.join(', '), email:em.join(', '), msg:ms.join('; '), note:cell(row,ci.note)};
      if(!p.phone && !p.email && !p.msg && !fio) continue;
      LOCALDATA.clients[idx].contacts.push(p); linked++; }
    // сводные контакты клиента: телефоны контактных лиц идут первыми, как в Saby CRM
    LOCALDATA.clients.forEach(c=>{ if(!c.contacts.length) return; const ph=[...new Set([...c.contacts.flatMap(p=>p.phone?p.phone.split(/,\s*/):[]), ...(c.orgPhone?c.orgPhone.split(/,\s*/):[])])]; if(c.orgPhone===undefined) c.orgPhone=c.phone||''; c.phone=[...new Set([...c.contacts.flatMap(p=>p.phone?p.phone.split(/,\s*/):[]), ...String(c.orgPhone||'').split(/,\s*/)])].filter(Boolean).join(', '); const em=[...new Set([...c.contacts.flatMap(p=>p.email?p.email.split(/,\s*/):[]), ...String(c.email||'').split(/,\s*/)])].filter(Boolean); c.email=em.join(', '); });
    LOCALDATA.meta={...LOCALDATA.meta, contacts:{count:linked, orphan, at:Date.now()}};
    let saveErr=null;
    try{ await IDB.put('bulk','clients',LOCALDATA.clients); await IDB.put('bulk','meta',LOCALDATA.meta); }
    catch(e){ saveErr=e; }
    buildClientIndex();
    closeModal(); toast(saveErr ? ('Контакты на экране, CRM не сохранила: '+(saveErr.message||saveErr)) : `Контактных лиц привязано: ${linked}${orphan?` · без клиента в базе: ${orphan}`:''}`); render(); };
}
/* ---- web enrichment: export INN list / import found contacts ---- */
let LAST_CLIENT_LIST=[];
function csvEsc(v){ v=String(v==null?'':v); return /[;"\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v; }
function exportInnList(){
  const rows=LAST_CLIENT_LIST.filter(({c})=>c.inn);
  if(!rows.length){ toast('В текущем списке нет клиентов с ИНН'); return; }
  const text='﻿ИНН;Название\n'+rows.map(({c})=>csvEsc(c.inn)+';'+csvEsc(c.name)).join('\n');
  const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'})); a.download='inn_dlya_poiska_'+rows.length+'.csv'; document.body.appendChild(a); a.click(); setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},1000);
  toast(`Выгружено ${rows.length} ИНН (только ИНН и название). Файл — в «Загрузках».`);
}
function enrichModal(){
  openModal(`<h2>Загрузить контакты, найденные в интернете</h2><div class="small muted" style="margin-bottom:8px">Файл с колонками: ИНН, Телефон, Email, Сайт, Мессенджеры, Соцсети, Руководитель, Источник. Контакты добавятся к клиентам с тем же ИНН: существующие данные не стираются, новые дописываются.</div><input type="file" id="enFile" accept=".csv,.xlsx,.txt" class="btn" style="width:100%"><div id="enBody" class="small" style="margin-top:8px"></div><div class="mrow"><button class="btn" id="mNo">Закрыть</button></div>`);
  $('#mNo').onclick=closeModal;
  $('#enFile').onchange=async e=>{ const f=e.target.files[0]; if(!f) return; try{
    const rows=await readTable(f); const H=(rows[0]||[]).map(h=>fnorm(h)); const col=re=>H.findIndex(h=>re.test(h));
    const ci={inn:col(/^инн/),phone:col(/телефон/),email:col(/почт|mail/),site:col(/сайт/),messengers:col(/мессенджер/),social:col(/соц/),director:col(/руковод/),src:col(/источ/)};
    if(ci.inn<0) throw new Error('нет колонки ИНН');
    let upd=0, notFound=0; const now0=Date.now();
    for(let r=1;r<rows.length;r++){ const row=rows[r]; const inn=String(row[ci.inn]||'').replace(/\D/g,''); if(!inn) continue; const idx=CLIENT_BY_INN.get(inn); if(idx===undefined){ notFound++; continue; } const c=LOCALDATA.clients[idx]; let ch=false;
      const merge=(k,v,sep)=>{ v=String(v||'').trim(); if(!v||v==='—'||v==='-') return; const cur=c[k]?String(c[k]).split(/,\s*|;\s*/):[]; const add=v.split(/,\s*|;\s*/).filter(x=>x&&!cur.some(y=>fnorm(y)===fnorm(x))); if(add.length){ c[k]=[...cur,...add].join(sep||', '); ch=true; } };
      merge('phone',row[ci.phone]); merge('email',row[ci.email]); merge('site',row[ci.site]); merge('messengers',row[ci.messengers],'; '); merge('social',row[ci.social]);
      if(ci.director>=0 && row[ci.director] && !c.director){ c.director=String(row[ci.director]).trim(); c.directorPos=c.directorPos||'Руководитель'; ch=true; }
      if(ch){ c.webAt=now0; if(ci.src>=0&&row[ci.src]) c.webSource=String(row[ci.src]).trim(); upd++; } }
    await IDB.put('bulk','clients',LOCALDATA.clients); buildClientIndex();
    $('#enBody').innerHTML=`Обновлено клиентов: <b>${upd}</b>${notFound?` · ИНН не найдено в базе: ${notFound}`:''}`; render();
  }catch(err){ $('#enBody').innerHTML=`<span style="color:var(--bad)">Не удалось загрузить: ${esc(err.message||err)}</span>`; } };
}
/* ---- views: clients & catalog ---- */
let CL_Q='', CL_RESP='', CL_PAGE=0, CAT_Q='', CAT_G='', CAT_PAGE=0;
function queryInn(raw){
  const compact=String(raw||'').replace(/\s+/g,'');
  if(/[a-zа-яё]/i.test(compact)) return '';
  return innDigits(raw);
}
let PARTY_Q={inn:'', state:'', party:null, error:''};
function schedulePartyLookup(inn){
  if(!inn) return;
  if(PARTY_Q.inn===inn && (PARTY_Q.state==='loading'||PARTY_Q.state==='done'||PARTY_Q.state==='error')) return;
  const auth=platformAuth();
  if(!auth) return;
  PARTY_Q={inn, state:'loading', party:null, error:''};
  deskFetch('/api/v1/desk/party/by-inn',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth.access_token,'X-Org-Id':auth.org_id},body:JSON.stringify({inn})})
    .then(async r=>{
      if(PARTY_Q.inn!==inn) return;
      if(!r.ok){ PARTY_Q={inn, state:'error', party:null, error:'Реестр не ответил'}; render(); return; }
      const party=await r.json();
      if(PARTY_Q.inn!==inn) return;
      PARTY_Q={inn, state:'done', party, error:''};
      const box=crmRoot()&&crmRoot().querySelector('[data-flt="cl_q"], [data-flt="p_q"]');
      const pos=box?box.selectionStart:null;
      const which=box&&box.dataset?box.dataset.flt:'';
      render();
      const again=which&&crmRoot()&&crmRoot().querySelector(`[data-flt="${which}"]`);
      if(again){ again.focus(); try{ if(pos!=null) again.setSelectionRange(pos,pos); }catch(e){} }
    })
    .catch(()=>{ if(PARTY_Q.inn===inn){ PARTY_Q={inn, state:'error', party:null, error:'Реестр не ответил'}; render(); } });
}
function partySearchPanel(inn){
  if(!inn) return '';
  if(LOCALDATA.clients.some(c=>String(c.inn||'').replace(/\D/g,'')===inn)) return '';
  if(PARTY_Q.inn!==inn || !PARTY_Q.state) schedulePartyLookup(inn);
  if(PARTY_Q.inn!==inn || PARTY_Q.state==='loading' || !PARTY_Q.state) return `<div class="panel"><h2>ИНН ${esc(inn)}</h2><div class="small muted busy">В базе нет. Ищем в реестре…</div></div>`;
  if(PARTY_Q.state==='error') return `<div class="panel"><h2>ИНН ${esc(inn)}</h2><div class="small">${esc(PARTY_Q.error||'Реестр не ответил')}</div></div>`;
  const p=PARTY_Q.party||{};
  if(!p.found) return `<div class="panel"><h2>ИНН ${esc(inn)}</h2><div class="small">${esc(p.error||p.kind_label||'В реестре не найдено')}</div></div>`;
  const src=p.source==='dadata'?'DaData':p.source==='registry'?'реестр':'ФНС';
  const npd=inn.length===12?(p.self_employed===true?'Самозанятый: да':p.self_employed===false?'Самозанятый: нет':'Самозанятый: ФНС не ответила'):'';
  return `<div class="panel"><h2 style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${esc(p.name||'Организация')} <span class="tag">${esc(p.kind_label||'')}</span><span class="tag">${esc(src)}</span></h2><div class="small" style="line-height:1.6">ИНН ${esc(p.inn||inn)}${p.kpp?' · КПП '+esc(p.kpp):''}${p.ogrn?' · ОГРН '+esc(p.ogrn):''}<br>${p.director?esc(p.director)+'<br>':''}${p.address?esc(p.address)+'<br>':''}${p.status?esc(p.status)+'<br>':''}${p.okved?'ОКВЭД '+esc(p.okved)+'<br>':''}${npd?esc(npd):''}</div><div class="small muted" style="margin-top:6px">Этой фирмы не было в вашей базе. Данные взяты из реестра.</div><div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button class="btn pri sm" data-party-add>Добавить в базу</button><button class="btn sm" data-party-deal>Создать сделку</button></div></div>`;
}
function innWhere(inn){
  const idx=LOCALDATA.clients.findIndex(c=>String(c.inn||'').replace(/\D/g,'')===inn);
  if(idx>=0){ const c=LOCALDATA.clients[idx]; return `<div class="panel"><h2>${esc(c.name||'')}</h2><div class="small">ИНН ${esc(inn)} есть в базе клиентов, отдельной сделки с этим ИНН нет.</div><div style="display:flex;gap:8px;margin-top:10px"><button class="btn pri sm" data-client-lead="${idx}">Создать сделку</button><button class="btn sm" data-client="${idx}">Карточка</button></div></div>`; }
  return partySearchPanel(inn);
}
async function addFoundParty(openDeal){
  const p=PARTY_Q.party;
  if(!p||!p.found) return;
  const inn=String(p.inn||'').replace(/\D/g,'');
  let idx=LOCALDATA.clients.findIndex(c=>String(c.inn||'').replace(/\D/g,'')===inn);
  if(idx<0){
    LOCALDATA.clients.push({name:p.name||('ИНН '+inn), inn, kpp:p.kpp||'', address:p.address||'', director:p.director||'', okved:p.okved||'', comment:[p.status, p.ogrn?('ОГРН '+p.ogrn):'', p.kind_label].filter(Boolean).join(' · ')});
    idx=LOCALDATA.clients.length-1;
    LOCALDATA.meta={...LOCALDATA.meta, clients:{...(LOCALDATA.meta.clients||{}), count:LOCALDATA.clients.length}};
    buildClientIndex();
    try{ await IDB.put('bulk','clients',LOCALDATA.clients,{localOnly:true}); await IDB.put('bulk','meta',LOCALDATA.meta,{localOnly:true}); }catch(e){}
    try{
      if(typeof window.__wcbPushBulk==='function'){
        await window.__wcbPushBulk('clients', LOCALDATA.clients);
        await window.__wcbPushBulk('meta', LOCALDATA.meta);
      }
    }catch(e){ toast('Фирма на экране, CRM не сохранила: '+(e.message||e)); }
  }
  if(openDeal) createLeadFromClient(idx);
  else { setF('cl_q', inn); toast('Добавлено в базу'); render(); }
}
function viewClients(){
  const all=Array.isArray(LOCALDATA.clients)?LOCALDATA.clients:[], meta=LOCALDATA.meta.clients;
  const innQ=queryInn(F.cl_q||'');
  const partyHtml=partySearchPanel(innQ);
  if(!all.length && S.clientsSync==='loading') return `${partyHtml}<div class="panel"><input class="btn fq" data-flt="cl_q" placeholder="ИНН — найти" value="${esc(F.cl_q||'')}" style="width:100%;text-align:left"></div>`;
  if(!all.length) return `${syncBanner()}${partyHtml}<div class="panel"><input class="btn fq" data-flt="cl_q" placeholder="ИНН — найти" value="${esc(F.cl_q||'')}" style="width:100%;text-align:left"></div><div class="panel"><h2>Клиентская база пуста</h2><div class="small" style="line-height:1.6;margin-bottom:10px">Выгрузите клиентов из Saby: Компании → «Клиенты» → «Выгрузить» → XLSX. Файл «Компании.xlsx» появится в папке «Загрузки». Затем нажмите кнопку ниже и выберите этот файл.</div><button class="btn pri" data-imp-open="clients">Импортировать из файла Saby</button></div>`;
  const Q=F.cl_q||''; const q=fnorm(Q); const qd=Q.replace(/\D/g,'');
  const linked=new Set(S.leads.filter(l=>l.clientIdx>=0).map(l=>l.clientIdx));
  let list=all.map((c,i)=>({c,i}));
  if(F.cl_resp) list=list.filter(x=>F.cl_resp==='none'?!x.c.responsible:(x.c.responsible||'')===F.cl_resp);
  if(F.cl_folder) list=list.filter(x=>(x.c.folder||'')===F.cl_folder);
  if(F.cl_tag) list=list.filter(x=>String(x.c.tags||'').split(/[,;]/).map(t=>t.trim()).includes(F.cl_tag));
  if(F.cl_region) list=list.filter(x=>fnorm(x.c.address||'').includes(fnorm(F.cl_region)));
  if(F.cl_deal) list=list.filter(x=>F.cl_deal==='yes'?linked.has(x.i):!linked.has(x.i));
  if(F.cl_contact) list=list.filter(x=>F.cl_contact==='phone'?!!x.c.phone:F.cl_contact==='nophone'?!x.c.phone:F.cl_contact==='email'?!!x.c.email:F.cl_contact==='director'?!!x.c.director:F.cl_contact==='inn'?!!x.c.inn:(!x.c.phone&&!x.c.email));
  if(F.cl_edo) list=list.filter(x=>F.cl_edo==='none'?!x.c.edoOp:String(x.c.edoOp||'').split(', ').includes(F.cl_edo));
  if(F.cl_kassa) list=list.filter(x=>(x.c.kassa||'')===F.cl_kassa);
  if(q) list=list.filter(({c})=>fnorm(c.name+' '+(c.director||'')+' '+(c.address||'')+' '+(c.email||'')+' '+(c.tags||'')+' '+(c.folder||'')+' '+(c.comment||'')).includes(q) || (qd.length>=4 && ((c.inn||'')+' '+String(c.phone||'').replace(/\D/g,'')).includes(qd)));
  LAST_CLIENT_LIST=list;
  const per=100, pages=Math.max(1,Math.ceil(list.length/per)); if(CL_PAGE>=pages) CL_PAGE=0;
  const resp=[...new Set(all.map(c=>c.responsible).filter(Boolean))].sort();
  const freq=(arr)=>{const m=new Map(); arr.forEach(v=>{ if(v) m.set(v,(m.get(v)||0)+1); }); return [...m.entries()].sort((a,b)=>b[1]-a[1]);};
  const folders=freq(all.map(c=>c.folder)).slice(0,100).map(([v,n])=>[v,v+' ('+n+')']);
  const tags=freq(all.flatMap(c=>String(c.tags||'').split(/[,;]/).map(t=>t.trim()))).slice(0,100).map(([v,n])=>[v,v+' ('+n+')']);
  const edoOpts=freq(all.flatMap(c=>String(c.edoOp||'').split(', ').filter(Boolean))).map(([v,n])=>[v,v+' ('+n+')']);
  const kassaOpts=freq(all.map(c=>c.kassa)).slice(0,60).map(([v,n])=>[v,v+' ('+n+')']);
  const regions=freq(all.map(c=>String(c.address||'').split(',')[0].trim())).slice(0,80).map(([v,n])=>[v,v+' ('+n+')']);
  const stPh=all.filter(c=>c.phone).length, stEm=all.filter(c=>c.email).length, stEdo=all.filter(c=>c.edoOp).length, stDir=all.filter(c=>c.director).length;
  return `${syncBanner()}<div class="kpis"><div class="kpi"><div class="l">С телефоном</div><div class="v">${stPh.toLocaleString('ru-RU')}</div><div class="s">из ${all.length.toLocaleString('ru-RU')}</div></div><div class="kpi"><div class="l">С email</div><div class="v">${stEm.toLocaleString('ru-RU')}</div></div><div class="kpi"><div class="l">С руководителем</div><div class="v">${stDir.toLocaleString('ru-RU')}</div></div><div class="kpi"><div class="l">Известен оператор ЭДО</div><div class="v">${stEdo.toLocaleString('ru-RU')}</div></div></div><div class="banner info">${all.length.toLocaleString('ru-RU')} клиентов из выгрузки Saby${meta?` (файл «${esc(meta.file)}», загружен ${fmtT(meta.at)})`:''}. <button class="btn sm" id="sabySync">Синхронизировать из файла Saby</button> <a href="#" data-imp-open="clients">Импортировать как новый список</a></div>
  ${fbar([['q','q','Название, ИНН, телефон, город, тег, комментарий…'],['s','resp','Все ответственные',[['none','— Без ответственного —'],...resp.map(r=>[r,r])]],['s','region','Все города / регионы',regions],['s','folder','Все папки / типы',folders],['s','tag','Все теги',tags],['s','deal','Сделки: все',[['yes','Есть сделка в CRM'],['no','Нет сделки']]],['s','contact','Контакты: любые',[['phone','Есть телефон'],['nophone','Нет телефона'],['email','Есть email'],['director','Есть руководитель'],['inn','Есть ИНН'],['none','Нет телефона и email']]],['s','edo','ЭДО: любой',[...edoOpts,['none','Нет данных об ЭДО']]],['s','kassa','Касса: любая',kassaOpts]],'cl_')}
  ${partyHtml}
  ${meta&&meta.stats?`<details class="panel" style="padding:10px 14px"><summary class="small" style="cursor:pointer"><b>Сведения об импорте</b>: файл «${esc(meta.file)}»${meta.fileDate?' от '+fmtT(meta.fileDate):''} — колонки и заполненность (без данных)</summary><div style="margin-top:8px;max-height:300px;overflow:auto">${statsTable(meta.stats,meta.total)}</div></details>`:''}
  <div class="panel"><h2 style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">Найдено: ${list.length.toLocaleString('ru-RU')}<span style="margin-left:auto"></span><button class="btn sm" id="innExport" title="Выгрузить только ИНН и названия текущего списка для поиска контактов в интернете">ИНН для поиска (CSV)</button><button class="btn sm" id="ctImp">Контактные лица Saby</button><button class="btn sm" id="enrichImp">Найденные контакты</button><button class="btn sm" data-cl-remove>Удалить по файлу</button></h2>
  <table><tr><th>Клиент</th><th>ИНН</th><th>Руководитель</th><th>Телефон</th><th>Email</th><th>ЭДО</th><th>Адрес / регион</th><th>Ответственный</th><th></th></tr>
  ${list.slice(CL_PAGE*per,(CL_PAGE+1)*per).map(({c,i})=>`<tr style="cursor:pointer" data-client="${i}"><td><b>${esc(c.name)}</b>${c.webAt?' <span class="tag" title="Контакты дополнены из интернета">сеть</span>':''}${(c.contacts||[]).length?` <span class="tag" title="Контактные лица из Saby">${c.contacts.length}</span>`:''}${linked.has(i)?' <span class="tag">есть сделка</span>':''}</td><td class="small">${esc(c.inn||'')}</td><td class="small">${esc(c.director||'')}${c.director?'<div class="muted">'+esc(c.directorPos||'')+'</div>':''}</td><td class="small">${(c.contacts||[]).some(p=>p&& (p.fio||p.phone))? (c.contacts||[]).filter(p=>p&&(p.fio||p.phone)).slice(0,3).map(p=>esc([p.fio,p.pos,p.phone].filter(Boolean).join(' · '))).join('<br>') : (esc(c.phone||'')||'<span class="muted">—</span>')}</td><td class="small">${esc(c.email||'')}</td><td class="small">${esc(c.edoOp||'')||'<span class="muted">нет данных</span>'}</td><td class="small">${esc(c.address||'')}</td><td class="small">${esc(c.responsible||'')}</td><td><button class="btn sm" data-client-lead="${i}">Сделка</button></td></tr>`).join('')}
  </table>
  <div style="display:flex;gap:8px;align-items:center;margin-top:10px"><button class="btn sm" data-clpage="-1" ${CL_PAGE?'':'disabled'}>←</button><span class="small muted">Стр. ${CL_PAGE+1} из ${pages}</span><button class="btn sm" data-clpage="1" ${CL_PAGE<pages-1?'':'disabled'}>→</button></div></div>`;
}
const SABY_HIST_CACHE = {};
const SABY_DOC_INDEX = {};
const SABY_HIST_ORDER = ['task','invoice','invoice_in','realization','realization_in','contract','order','order_in','reconciliation','other'];
const SABY_HIST_HIDDEN = new Set(['correspondence_out','correspondence_in']);
const SABY_HIST_TABS = [
  {id:'task', kinds:['task'], title:'Наряды'},
  {id:'invoice', kinds:['invoice','invoice_in'], title:'Счета'},
  {id:'ship', kinds:['realization','realization_in'], title:'Реализации'},
  {id:'docs', kinds:['contract','order','order_in','reconciliation','other'], title:'Документы'},
];
function _sabyErr(data, status){
  const d=data&&data.detail;
  if(typeof d==='string') return d;
  if(Array.isArray(d)) return d.map(x=>x.msg||x.message||JSON.stringify(x)).join('; ');
  if(d&&typeof d==='object'&&d.message) return String(d.message);
  return (data&&data.message)||('HTTP '+status);
}
function sabyAuthHeaders(){
  const auth=platformAuth();
  if(!auth) return null;
  return {Authorization:'Bearer '+auth.access_token,'X-Org-Id':auth.org_id,'Content-Type':'application/json'};
}
function indexSabyDocs(data){
  (data&&data.items||[]).forEach(it=>{ if(it&&it.saby_id) SABY_DOC_INDEX[it.saby_id]=it; });
}
async function fetchSabyHistory(inn, forceSync){
  const digits=innDigits(inn);
  if(!digits) throw new Error('Нужен ИНН 10 или 12 цифр');
  const headers=sabyAuthHeaders();
  if(!headers) throw new Error('Войдите в офис');
  if(forceSync){
    const r=await deskFetch('/api/v1/desk/saby/history/sync',{method:'POST',headers,body:JSON.stringify({inn:digits,with_messages:true})});
    const data=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(_sabyErr(data, r.status));
    SABY_HIST_CACHE[digits]=data;
    indexSabyDocs(data);
    return data;
  }
  if(SABY_HIST_CACHE[digits]) return SABY_HIST_CACHE[digits];
  const r=await deskFetch('/api/v1/desk/saby/history?inn='+encodeURIComponent(digits),{headers});
  const data=await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(_sabyErr(data, r.status));
  SABY_HIST_CACHE[digits]=data;
  indexSabyDocs(data);
  return data;
}
function sabyDocTitle(it){
  return it.reglament||it.title||it.number||it.type||'Документ';
}
function renderClientDocsHtml(data, inn, activeTab){
  const digits=String(inn||'').replace(/\D/g,'');
  if(!data){
    return `<div class="client-docs" data-saby-inn="${esc(digits)}"><div class="small muted">Загрузка задач, переписки и документов…</div></div>`;
  }
  const items=(Array.isArray(data.items)?data.items:[]).filter(it=>!SABY_HIST_HIDDEN.has(it.kind));
  indexSabyDocs(data);
  const tab=activeTab||SABY_HIST_TABS[0].id;
  const primaryKinds=new Set(SABY_HIST_TABS.filter(t=>t.id!=='docs').flatMap(t=>t.kinds));
  const rowsFor=t=>{
    if(t.id==='docs') return items.filter(it=>t.kinds.includes(it.kind)||!primaryKinds.has(it.kind));
    return items.filter(it=>t.kinds.includes(it.kind));
  };
  const tabs=SABY_HIST_TABS.map(t=>{
    const count=rowsFor(t).length;
    return `<button type="button" class="btn sm client-doc-tab ${tab===t.id?'pri':''}" data-client-tab="${t.id}" data-saby-inn="${esc(digits)}">${esc(t.title)}${count?` · ${count}`:''}</button>`;
  }).join('');
  const cur=SABY_HIST_TABS.find(t=>t.id===tab)||SABY_HIST_TABS[0];
  const rows=rowsFor(cur);
  const list=rows.length?rows.slice(0,120).map(it=>`<button type="button" class="client-doc-row" data-saby-doc="${esc(it.saby_id)}">
      <span class="client-doc-main"><b>${esc(sabyDocTitle(it))}</b>${it.number?`<span class="muted"> · № ${esc(it.number)}</span>`:''}<span class="muted"> · ${esc(it.date||'')}</span></span>
      <span class="client-doc-meta">${it.sum?`<b>${esc(it.sum)}</b>`:''}${it.state?`<span class="tag">${esc(it.state)}</span>`:''}${(it.messages||[]).length?`<span class="tag">${(it.messages||[]).length} сообщ.</span>`:''}</span>
    </button>`).join('')
    :`<div class="small muted" style="padding:8px 0">${data.configured===false?'Подключение к кабинету Saby на сервере ещё не настроено.':'В этом разделе пока пусто.'}</div>`;
  const warn=(data.warnings||[]).length?`<div class="small" style="color:var(--warn);margin-top:6px">${esc(data.warnings.slice(0,2).join('; '))}</div>`:'';
  return `<div class="client-docs" data-saby-inn="${esc(digits)}" data-active-tab="${esc(tab)}">
    <div class="client-doc-tabs">${tabs}</div>
    <div class="client-doc-list">${list}</div>
    ${warn}
  </div>`;
}
let CLIENT_CARD_OPTS=null;
function sabyMsgsHtml(messages){
  const list=messages||[];
  if(!list.length) return '<div class="small muted" id="sabyMsgEmpty">Сообщений нет</div>';
  return list.map(m=>{
    const who=[m.from,m.datetime].filter(Boolean).join(' · ');
    return `<div class="saby-msg-card"><div class="small muted">${esc(who||'')}</div><div>${esc(m.text||'(без текста)')}</div>${(m.files||[]).length?`<div class="small muted">Файлы: ${esc(m.files.map(f=>f.name||f.id).filter(Boolean).join(', '))}</div>`:''}</div>`;
  }).join('');
}
function openSabyDocModal(docId){
  const it=SABY_DOC_INDEX[docId];
  if(!it){ toast('Документ не найден'); return; }
  const title=sabyDocTitle(it);
  const typeLabel=it.reglament||it.kind_label||it.type||'';
  const noteBlock=it.note?`<div class="fld full"><label>Примечание</label><div class="small" style="white-space:pre-wrap;line-height:1.45">${esc(it.note)}</div>${it.note_truncated||/\.\.\./.test(it.note)?`<div class="small muted" style="margin-top:4px">В API Saby примечание обрезано. Полный текст — в карточке наряда в кабинете.</div>`:''}</div>`:'';
  openModal(`<h2>${esc(title)}</h2>
    <div class="grid2">
      <div class="fld"><label>Тип</label><div class="small">${esc(typeLabel)}</div></div>
      <div class="fld"><label>Дата</label><div class="small">${esc(it.date||it.created_at||'')}</div></div>
      <div class="fld"><label>Номер</label><div class="small">${esc(it.number||'—')}</div></div>
      <div class="fld"><label>Сумма</label><div class="small">${esc(it.sum||'—')}</div></div>
      <div class="fld"><label>Состояние</label><div class="small">${esc(it.state||'—')}</div></div>
      <div class="fld"><label>Направление</label><div class="small">${esc(it.direction||'—')}</div></div>
      ${noteBlock}
    </div>
    <h3 style="font-size:13px;margin:14px 0 6px">Переписка / комментарии</h3>
    <div id="sabyMsgBox">${(it.messages||[]).length?sabyMsgsHtml(it.messages):'<div class="small muted">Загрузка переписки…</div>'}</div>
    <div class="mrow"><button class="btn" id="mBack" type="button">← К клиенту</button>${it.link?`<a class="btn" href="${esc(it.link)}" target="_blank" rel="noopener">В кабинете Saby</a>`:''}<button class="btn pri" id="mNo" type="button">Закрыть</button></div>`);
  const back=()=>{ if(CLIENT_CARD_OPTS!=null) openClientCard(CLIENT_CARD_OPTS); else closeModal(); };
  $('#mBack').onclick=back;
  $('#mNo').onclick=closeModal;
  // Диалоги нарядов догружаем по клику — полный sync по 100+ нарядам не успевает до таймаута.
  if(!(it.messages||[]).length){
    const headers=sabyAuthHeaders();
    let inn=it.counterparty_inn||'';
    if(!inn && CLIENT_CARD_OPTS && typeof CLIENT_CARD_OPTS==='object') inn=CLIENT_CARD_OPTS.inn||'';
    if(!inn && typeof CLIENT_CARD_OPTS==='number' && LOCALDATA.clients[CLIENT_CARD_OPTS]) inn=LOCALDATA.clients[CLIENT_CARD_OPTS].inn||'';
    const digits=String(inn||'').replace(/\D/g,'');
    if(headers && digits && it.saby_id){
      deskFetch('/api/v1/desk/saby/history/messages',{method:'POST',headers,body:JSON.stringify({inn:digits,saby_id:it.saby_id})})
        .then(async r=>{
          const data=await r.json().catch(()=>({}));
          if(!r.ok) throw new Error(_sabyErr(data,r.status));
          it.messages=data.messages||[];
          SABY_DOC_INDEX[it.saby_id]=it;
          const box=document.getElementById('sabyMsgBox');
          if(box) box.innerHTML=sabyMsgsHtml(it.messages);
        })
        .catch(err=>{
          const box=document.getElementById('sabyMsgBox');
          if(box) box.innerHTML=`<div class="small" style="color:var(--bad)">${esc(err.message||err)}</div>`;
        });
    }else{
      const box=document.getElementById('sabyMsgBox');
      if(box) box.innerHTML=sabyMsgsHtml([]);
    }
  }
}
async function mountClientDocs(root, inn){
  if(!root) return;
  const digits=innDigits(inn);
  if(!digits){
    root.innerHTML='<div class="small muted">Нет ИНН — задачи и документы из кабинета подтянуть нельзя.</div>';
    return;
  }
  root.innerHTML=renderClientDocsHtml(null, digits, 'task');
  try{
    let data=null;
    try{ data=await fetchSabyHistory(digits, false); }catch(e){ data=null; }
    if(data) root.innerHTML=renderClientDocsHtml(data, digits, 'task');
    // Всегда дотягиваем свежие задачи/письма из кабинета (счета могли прийти раньше).
    if(data && data.configured===false) return;
    try{
      data=await fetchSabyHistory(digits, true);
      const wrap=document.querySelector('.client-docs[data-saby-inn="'+digits+'"]');
      const tab=(wrap&&wrap.dataset.activeTab)||'task';
      const target=document.getElementById('sabyHistMount')||wrap;
      if(target) target.innerHTML=renderClientDocsHtml(data, digits, tab);
    }catch(syncErr){
      if(!data) throw syncErr;
    }
  }catch(e){
    root.innerHTML=`<div class="client-docs" data-saby-inn="${esc(digits)}"><div class="small" style="color:var(--bad)">${esc(e.message||e)}</div></div>`;
  }
}
async function refreshSabySyncAllPanel(){
  const box=document.getElementById('sabySyncAllBox');
  if(!box) return;
  const headers=sabyAuthHeaders();
  if(!headers){ box.innerHTML='<div class="small muted">Нужен вход в офис</div>'; return; }
  try{
    const r=await deskFetch('/api/v1/desk/saby/history/sync-all',{headers});
    const data=await r.json();
    const p=data.progress||{};
    const conf=data.configured?'API кабинета подключён':'API кабинета не настроен (SBIS_* на сервере)';
    const st=p.status||(data.running?'running':'idle');
    const line=st==='running'?`Полная выгрузка: ${p.done||0}/${p.total||0}`:st==='done'?`Выгрузка завершена: ок ${p.ok||0}, ошибок ${p.failed||0}`:st==='error'?`Ошибка: ${p.error||'—'}`:'Полная выгрузка по всем клиентам ещё не запускалась';
    box.innerHTML=`<div class="small muted" style="margin-bottom:8px">${esc(conf)}. ${esc(line)}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" type="button" id="sabySyncAllStart" ${data.running||!data.configured?'disabled':''}>Выгрузить историю по всем клиентам</button>
      <button class="btn sm" type="button" id="sabySyncAllRefresh">Статус</button></div>`;
  }catch(e){
    box.innerHTML=`<div class="small" style="color:var(--bad)">${esc(e.message||e)}</div>`;
  }
}
function ensureClientBranches(branches){
  return (branches||[]).map(b=>({
    id: String(b&&b.id||'').trim()||uid('br'),
    name: String(b&&b.name||'').trim(),
    address: String(b&&b.address||'').trim(),
    phone: String(b&&b.phone||'').trim(),
  })).filter(b=>b.name||b.address||b.phone);
}
function branchKey(b, bi){ return String(b.id!=null&&b.id!==''?b.id:bi); }
function branchByKey(client, key){
  if(!client || !Array.isArray(client.branches)) return null;
  const branches = client.branches;
  const direct = branches.find(b=>String(b.id)===String(key));
  if(direct) return direct;
  const ix = +key;
  return Number.isFinite(ix) && branches[ix] ? branches[ix] : null;
}
function branchOptsHtml(branches, selected){
  return branches.map((b,bi)=>{
    const val = branchKey(b, bi);
    return `<option value="${esc(val)}" ${String(selected)===String(val)?'selected':''}>${esc([b.name,b.address,b.phone].filter(Boolean).join(' · '))}</option>`;
  }).join('');
}
function mailClip(raw){
  const parts=String(raw||'').split(/[,;\n]+/).map(s=>s.trim()).filter(Boolean);
  if(!parts.length) return '';
  const shown=parts.slice(0,2).map(esc).join(', ');
  const more=parts.length-2;
  return `<span class="mail-clip" title="${esc(parts.join(', '))}">${shown}${more>0?` <span class="muted">+${more}</span>`:''}</span>`;
}
function newEquipmentId(){ return 'eq_'+Date.now().toString(36)+Math.random().toString(36).slice(2,6); }
function normalizeEquipment(list){
  return (Array.isArray(list)?list:[]).map((e,i)=>({
    id:String((e&&e.id)||('eq'+i)),
    name:String((e&&e.name)||''),
    model:String((e&&e.model)||''),
    serial:String((e&&(e.serial||e.serialNumber))||''),
    note:String((e&&e.note)||''),
    branchId:String((e&&(e.branchId||e.branch_id))||''),
  }));
}
function equipmentChoices(c){
  return normalizeEquipment(c&&c.equipment).filter(e=>(e.name||e.model||e.serial).trim());
}
function equipmentLabel(e){
  if(!e) return '';
  return [e.name,e.model,e.serial].map(x=>String(x||'').trim()).filter(Boolean).join(' · ');
}
function equipmentSelectHtml(list, selected, id, label){
  if(!list.length) return '';
  const cap = label || 'Оборудование на диагностику';
  return `<div class="fld full"><label>${esc(cap)}</label><select id="${id}"><option value="">— не выбрано —</option>${list.map(e=>`<option value="${esc(e.id)}" ${String(selected||'')===String(e.id)?'selected':''}>${esc(equipmentLabel(e))}</option>`).join('')}</select></div>`;
}
function clientBranches(c){ return c ? ensureClientBranches(c.branches) : []; }
function clientRichness(c){
  if(!c) return 0;
  return equipmentChoices(c).length * 5 + clientBranches(c).length * 3;
}
function readClientCardDraftMeta(l, idx){
  if(!document.getElementById('clEquip') && !document.getElementById('clBranches')) return null;
  let cardIdx = typeof CLIENT_CARD_OPTS === 'number' ? CLIENT_CARD_OPTS : (CLIENT_CARD_OPTS && CLIENT_CARD_OPTS.idx);
  const leadInn = String(l && l.inn || '').replace(/\D/g, '');
  let cardInn = '';
  if(cardIdx >= 0 && LOCALDATA.clients[cardIdx]) cardInn = String(LOCALDATA.clients[cardIdx].inn || '').replace(/\D/g, '');
  else if(CLIENT_CARD_OPTS && CLIENT_CARD_OPTS.inn) cardInn = String(CLIENT_CARD_OPTS.inn).replace(/\D/g, '');
  if(leadInn && cardInn && leadInn !== cardInn) return null;
  if(idx >= 0 && cardIdx >= 0 && idx !== cardIdx) return null;
  const branches = ensureClientBranches([...document.querySelectorAll('#clBranches tr[data-br]')].map(tr=>({
    id: tr.getAttribute('data-br-id') || '',
    name:(tr.querySelector('[data-br-f="name"]') || {}).value || '',
    address:(tr.querySelector('[data-br-f="address"]') || {}).value || '',
    phone:(tr.querySelector('[data-br-f="phone"]') || {}).value || '',
  })).filter(b=>b.name || b.address || b.phone));
  const equipment = [...document.querySelectorAll('#clEquip tr[data-eq]')].map(tr=>({
    id:tr.getAttribute('data-eq-id') || newEquipmentId(),
    name:(tr.querySelector('[data-eq-f="name"]') || {}).value || '',
    model:(tr.querySelector('[data-eq-f="model"]') || {}).value || '',
    serial:(tr.querySelector('[data-eq-f="serial"]') || {}).value || '',
    branchId:(tr.querySelector('[data-eq-f="branch"]') || {}).value || '',
    note:'',
  })).filter(e=>e.name || e.model || e.serial);
  if(!branches.length && !equipment.length) return null;
  return {branches, equipment: normalizeEquipment(equipment)};
}
function clientForLeadEng(l){
  const inn = innDigits(l && l.inn || '');
  let idx = -1;
  let c = null;
  if(inn && CLIENT_BY_INN.has(inn)){
    idx = CLIENT_BY_INN.get(inn);
    c = LOCALDATA.clients[idx];
  }
  if(!c){
    idx = clientIdxForLeadFast(l);
    c = idx >= 0 ? LOCALDATA.clients[idx] : null;
  }else{
    const fast = clientIdxForLeadFast(l);
    if(fast >= 0 && fast !== idx){
      const alt = LOCALDATA.clients[fast];
      if(clientRichness(alt) > clientRichness(c)){ idx = fast; c = alt; }
    }
  }
  const draft = readClientCardDraftMeta(l, idx);
  if(draft){
    c = {...(c || {}), branches: draft.branches.length ? draft.branches : (c && c.branches) || [], equipment: draft.equipment.length ? draft.equipment : (c && c.equipment) || []};
    if(!c.name && l) c.name = l.company || l.name || '';
    if(!c.inn && inn) c.inn = inn;
  }
  if(c) c.branches = ensureClientBranches(c.branches);
  return {idx, client: c};
}
function equipmentChoicesForBranch(c, branchKey){
  const all = equipmentChoices(c);
  const key = String(branchKey || '').trim();
  if(!key) return all;
  return all.filter(e=>String(e.branchId||'')===key);
}
function equipmentLabelsJoin(list){
  return (list||[]).map(e=>equipmentLabel(e)).filter(Boolean).join('; ');
}
function branchSelectHtml(branches, selected, id, label){
  const cap = label || 'Филиалы';
  if(!branches.length){
    return `<div class="fld full"><label>${esc(cap)}</label><div class="small muted">Филиалы не заданы — в карточке клиента (блок «Договор и филиалы») добавьте точку и нажмите «Сохранить».</div></div>`;
  }
  return `<div class="fld full"><label>${esc(cap)}</label><select id="${id}"><option value="">— не выбран —</option>${branchOptsHtml(branches, selected)}</select></div>`;
}
function mountBranchEquipmentPick(opts){
  const getClient = typeof opts.getClient === 'function' ? opts.getClient : ()=>opts.client;
  const branchSelId = opts.branchSelId;
  const eqWrapId = opts.eqWrapId;
  const eqSelId = opts.eqSelId || 'engEqLabel';
  const paint = ()=>{
    const wrap = document.getElementById(eqWrapId);
    if(!wrap) return;
    const client = getClient();
    const branchEl = document.getElementById(branchSelId);
    const branchKey = branchEl ? String(branchEl.value || '') : '';
    if(!branchKey){
      wrap.innerHTML = '';
      return;
    }
    const list = equipmentChoicesForBranch(client, branchKey);
    const text = equipmentLabelsJoin(list);
    wrap.innerHTML = `<div class="fld full"><label>Оборудование</label><input id="${esc(eqSelId)}" readonly value="${esc(text)}" placeholder="${text ? '' : 'На этой точке в карточке оборудование не указано'}" style="width:100%;opacity:1"></div>`;
  };
  const sel = document.getElementById(branchSelId);
  if(sel) sel.addEventListener('change', paint);
  paint();
}
function openClientCard(opts){
  let c=null, idx=-1;
  if(typeof opts==='number'){ idx=opts; c=LOCALDATA.clients[idx]; CLIENT_CARD_OPTS=idx; }
  else if(opts&&opts.idx>=0){ idx=opts.idx; c=LOCALDATA.clients[idx]; CLIENT_CARD_OPTS={idx}; }
  else if(opts&&(opts.inn||opts.name||opts.phone||opts.company)){
    idx=findClientIndex({inn:opts.inn, name:opts.name, company:opts.company||opts.name, phone:opts.phone});
    if(idx<0 && opts.inn){
      const inn=innDigits(opts.inn);
      idx=LOCALDATA.clients.findIndex(x=>innDigits(x.inn)===inn);
    }
    if(idx>=0) c=LOCALDATA.clients[idx];
    else {
      const inn=innDigits(opts.inn);
      c={name:opts.name||opts.company||(inn?('ИНН '+inn):'Клиент'), inn:inn||undefined, phone:opts.phone||''};
    }
    CLIENT_CARD_OPTS=idx>=0?idx:{inn:c.inn||'', name:c.name};
  } else { CLIENT_CARD_OPTS=opts; }
  if(!c){ toast('Клиент не найден в базе'); return; }
  const fromDb=idx>=0;
  const inn=innDigits(c.inn);
  const leads=(idx>=0?S.leads.filter(l=>l.clientIdx===idx||(inn&&innDigits(l.inn)===inn)):S.leads.filter(l=>inn&&innDigits(l.inn)===inn)).filter(dealVisible);
  const fields=['inn','kpp','director','directorPos','phone','fax','email','messengers','site','social','edoOp','edoId','address','shopAddress','responsible','folder','tags','okved','kassa','software','devices','ofd','acquiring','supportContract','egais','comment'];
  const fieldFull=k=>['comment','address','edoId','shopAddress','okved','messengers','social','site','email','name'].includes(k);
  const respNames=team().filter(m=>m.active!==false && m.routing!=='none').map(m=>m.name);
  if(c.responsible && !respNames.includes(c.responsible)) respNames.unshift(c.responsible);
  const contactSeed=clientContactSeed(c);
  const contactRowsHtml=(rows)=>`<table id="clContacts"><tr><th>ФИО</th><th>Должность</th><th>Телефон</th><th>Email</th><th></th></tr>${(rows||[]).map((p,i)=>`<tr data-ct="${i}"><td class="small"><input data-ct-f="fio" value="${esc(p.fio||'')}" placeholder="ФИО" style="width:100%"></td><td class="small"><input data-ct-f="pos" value="${esc(p.pos||'')}" placeholder="Должность" style="width:100%"></td><td class="small"><input data-ct-f="phone" value="${esc(p.phone||'')}" placeholder="Телефон" style="width:100%"></td><td class="small"><input data-ct-f="email" value="${esc(p.email||'')}" placeholder="Email" style="width:100%"></td><td><button class="btn sm" type="button" data-ct-del="${i}">×</button></td></tr>`).join('')}</table>`;
  const fieldsHtml=fromDb
    ? `<div class="grid2"><div class="fld full"><label>Название</label><input data-cl-f="name" value="${esc(c.name||'')}"></div>${fields.map(k=>k==='responsible'
        ? `<div class="fld"><label>${MAP_LABELS[k]||k}</label><select data-cl-f="responsible"><option value="">— не назначен —</option>${respNames.map(n=>`<option value="${esc(n)}" ${n===c.responsible?'selected':''}>${esc(n)}</option>`).join('')}</select></div>`
        : `<div class="fld ${fieldFull(k)?'full':''}"><label>${MAP_LABELS[k]||k}</label>${k==='comment'?`<textarea data-cl-f="${k}" rows="2">${esc(c[k]||'')}</textarea>`:`<input data-cl-f="${k}" value="${esc(c[k]||'')}">`}</div>`
      ).join('')}${c.webAt?`<div class="fld"><label>${MAP_LABELS.webAt||'webAt'}</label><div class="small">${fmtT(c.webAt)}</div></div>`:''}${c.last?`<div class="fld"><label>${MAP_LABELS.last||'last'}</label><div class="small">${esc(c.last)}</div></div>`:''}</div>`
    : `<div class="grid2">${fields.filter(k=>c[k]).map(k=>`<div class="fld ${fieldFull(k)?'full':''}"><label>${MAP_LABELS[k]||k}</label><div class="small">${k==='email'?mailClip(c[k]):esc(c[k])}</div></div>`).join('')||'<div class="fld full"><div class="small muted">Нет сохранённых полей карточки.</div></div>'}</div>`;
  if(!Array.isArray(c.branches)) c.branches=[];
  if(!Array.isArray(c.equipment)) c.equipment=[];
  c.branches = ensureClientBranches(c.branches);
  const branchRows=(c.branches||[]).map((b,bi)=>`<tr data-br="${bi}" data-br-id="${esc(b.id)}"><td class="small"><input data-br-f="name" value="${esc(b.name||'')}" placeholder="Филиал / точка" style="width:100%"></td><td class="small"><input data-br-f="address" value="${esc(b.address||'')}" placeholder="Адрес" style="width:100%"></td><td class="small"><input data-br-f="phone" value="${esc(b.phone||'')}" placeholder="Телефон" style="width:100%"></td><td><button class="btn sm" type="button" data-br-del="${bi}">×</button></td></tr>`).join('');
  c.equipment = normalizeEquipment(c.equipment);
  openModal(`<h2>${esc(c.name||'Клиент')}</h2>
  ${fromDb?'':'<div class="banner info" style="margin-bottom:10px">Клиент не найден в разделе «Клиенты» — показаны только данные сделки. Добавьте ИНН/телефон или заведите карточку в базе.</div>'}
  ${fieldsHtml}
  ${fromDb?`<div class="box" style="margin-top:12px"><h3>Контактные лица</h3>
    <div class="small muted" style="margin-bottom:8px">ФИО, должность и телефон. Можно добавить человека или поправить уже записанного.</div>
    <div id="clContactsWrap">${contactRowsHtml(contactSeed)}</div>
    <div class="row" style="gap:8px;margin-top:8px"><button class="btn sm" type="button" id="clCtAdd">+ Контакт</button></div>
  </div>
  <div class="box" style="margin-top:12px"><h3>Договор и филиалы</h3>
    <label class="small" style="display:flex;align-items:center;gap:8px;margin:8px 0"><input type="checkbox" id="clOnContract" ${clientOnContract(c)?'checked':''}> Клиент на договоре (задачи инженерии без счёта)${c.supportContract && c.onContract==null?` <span class="muted">· из выгрузки: ${esc(String(c.supportContract).slice(0,40))}</span>`:''}</label>
    <div class="small muted" style="margin-bottom:8px">Филиалы / торговые точки — можно выбрать в сделке. К оборудованию можно привязать филиал.</div>
    <table id="clBranches"><tr><th>Название</th><th>Адрес</th><th>Телефон</th><th></th></tr>${branchRows||''}</table>
    <div class="small muted" style="margin:12px 0 6px">Оборудование — список касс и устройств. Его выбирают при создании сделки и задачи на диагностику.${c.devices?` Из выгрузки: ${esc(String(c.devices).slice(0,160))}.`:''}</div>
    <table id="clEquip"><tr><th>Название</th><th>Модель</th><th>Заводской №</th><th>Филиал</th><th></th></tr></table>
    <div id="clSaveBanner" class="banner ok" style="display:none;margin-top:8px">Сохранено: карточка, контакты, филиалы и оборудование записаны в базу клиентов.</div>
    <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap"><button class="btn sm" type="button" id="clBrAdd">+ Филиал</button><button class="btn sm" type="button" id="clEqAdd">+ Оборудование</button><button class="btn sm pri" type="button" id="clSaveMeta">Сохранить</button></div>
  </div>`:''}
  ${fromDb?'':((c.contacts||[]).length?`<h3 style="font-size:13px;margin:14px 0 6px">Контактные лица (${c.contacts.length})</h3><table>${c.contacts.map(p=>`<tr><td class="small"><b>${esc(p.fio||'')}</b><div class="muted">${esc(p.pos||'')}</div></td><td class="small">${esc(p.phone||'')}</td><td class="small">${esc(p.email||'')}</td><td class="small">${esc(p.msg||'')}</td></tr>`).join('')}</table>`:'')}
  ${c.extra?`<details style="margin-top:10px"><summary class="small" style="cursor:pointer"><b>Доп. поля</b> (${Object.keys(c.extra).length})</summary><div class="grid2" style="margin-top:6px">${Object.entries(c.extra).map(([k,v])=>`<div class="fld"><label>${esc(k)}</label><div class="small">${esc(v)}</div></div>`).join('')}</div></details>`:''}
  <h3 style="font-size:13px;margin:14px 0 6px">Задачи, переписка и документы</h3>
  <div id="sabyHistMount">${renderClientDocsHtml(null, inn, 'task')}</div>
  <h3 style="font-size:13px;margin:14px 0 6px">Сделки в CRM</h3>${leads.length?leads.map(l=>`<div class="task" style="cursor:pointer" data-open="${l.id}"><div style="flex:1"><div class="tt">${esc(l.topicLabel||l.task||l.aiSummary||'Сделка')}</div><div class="due">${esc(STAGE[l.stage].name)} · ${esc(l.owner||'')}</div></div></div>`).join(''):'<div class="small muted">Сделок пока нет</div>'}
  <div class="mrow"><button class="btn" id="mNo" type="button">Закрыть</button>${idx>=0?`<button class="btn pri" data-client-lead="${idx}" type="button">Создать сделку</button>`:''}</div>`);
  $('#mNo').onclick=closeModal;
  if(fromDb){
    const readBranches=()=>ensureClientBranches([...document.querySelectorAll('#clBranches tr[data-br]')].map(tr=>({
      id: tr.getAttribute('data-br-id')||'',
      name:(tr.querySelector('[data-br-f="name"]')||{}).value||'',
      address:(tr.querySelector('[data-br-f="address"]')||{}).value||'',
      phone:(tr.querySelector('[data-br-f="phone"]')||{}).value||'',
    })).filter(b=>b.name||b.address||b.phone));
    const readEquip=()=>[...document.querySelectorAll('#clEquip tr[data-eq]')].map(tr=>({
      id:tr.getAttribute('data-eq-id')||newEquipmentId(),
      name:(tr.querySelector('[data-eq-f="name"]')||{}).value||'',
      model:(tr.querySelector('[data-eq-f="model"]')||{}).value||'',
      serial:(tr.querySelector('[data-eq-f="serial"]')||{}).value||'',
      branchId:(tr.querySelector('[data-eq-f="branch"]')||{}).value||'',
      note:'',
    })).filter(e=>e.name||e.model||e.serial);
    const redrawEq=()=>{
      const tb=document.getElementById('clEquip');
      if(!tb) return;
      c.branches=readBranches();
      tb.innerHTML=`<tr><th>Название</th><th>Модель</th><th>Заводской №</th><th>Филиал</th><th></th></tr>`+(c.equipment||[]).map(e=>{
        const opts=`<option value="">— филиал —</option>`+branchOptsHtml(c.branches, e.branchId||'');
        return `<tr data-eq="1" data-eq-id="${esc(e.id)}"><td class="small"><input data-eq-f="name" value="${esc(e.name||'')}" placeholder="Касса, ФН, сканер" style="width:100%"></td><td class="small"><input data-eq-f="model" value="${esc(e.model||'')}" placeholder="Модель" style="width:100%"></td><td class="small"><input data-eq-f="serial" value="${esc(e.serial||'')}" placeholder="Заводской №" style="width:100%"></td><td class="small"><select data-eq-f="branch" style="width:100%">${opts}</select></td><td><button class="btn sm" type="button" data-eq-del="${esc(e.id)}">×</button></td></tr>`;
      }).join('');
      tb.querySelectorAll('[data-eq-del]').forEach(btn=>btn.onclick=()=>{ c.equipment=readEquip().filter(e=>e.id!==btn.getAttribute('data-eq-del')); redrawEq(); });
    };
    const redrawBr=()=>{
      const tb=document.getElementById('clBranches');
      if(!tb) return;
      tb.innerHTML=`<tr><th>Название</th><th>Адрес</th><th>Телефон</th><th></th></tr>`+(c.branches||[]).map((b,bi)=>`<tr data-br="${bi}" data-br-id="${esc(b.id)}"><td class="small"><input data-br-f="name" value="${esc(b.name||'')}" placeholder="Филиал / точка" style="width:100%"></td><td class="small"><input data-br-f="address" value="${esc(b.address||'')}" placeholder="Адрес" style="width:100%"></td><td class="small"><input data-br-f="phone" value="${esc(b.phone||'')}" placeholder="Телефон" style="width:100%"></td><td><button class="btn sm" type="button" data-br-del="${bi}">×</button></td></tr>`).join('');
      tb.querySelectorAll('[data-br-del]').forEach(btn=>btn.onclick=()=>{
        c.branches=readBranches();
        const removed=c.branches[+btn.dataset.brDel];
        const rid=removed&&removed.id;
        c.branches.splice(+btn.dataset.brDel,1);
        c.equipment=readEquip();
        if(rid && Array.isArray(c.equipment)) c.equipment.forEach(eq=>{ if(String(eq.branchId)===String(rid)) eq.branchId=''; });
        redrawBr();
        redrawEq();
      });
    };
    redrawBr();
    redrawEq();
    const readContacts=()=>[...document.querySelectorAll('#clContacts tr[data-ct]')].map(tr=>({
      fio:(tr.querySelector('[data-ct-f="fio"]')||{}).value||'',
      pos:(tr.querySelector('[data-ct-f="pos"]')||{}).value||'',
      phone:(tr.querySelector('[data-ct-f="phone"]')||{}).value||'',
      email:(tr.querySelector('[data-ct-f="email"]')||{}).value||'',
      msg:'',
    })).filter(p=>p.fio||p.pos||p.phone||p.email);
    const redrawContacts=(rows)=>{
      const wrap=document.getElementById('clContactsWrap');
      if(!wrap) return;
      wrap.innerHTML=contactRowsHtml(rows||[]);
      wrap.querySelectorAll('[data-ct-del]').forEach(btn=>btn.onclick=()=>{
        const next=readContacts();
        next.splice(+btn.getAttribute('data-ct-del'),1);
        redrawContacts(next);
      });
    };
    redrawContacts(contactSeed);
    const addCt=document.getElementById('clCtAdd');
    if(addCt) addCt.onclick=()=>{ const next=readContacts(); next.push({fio:'',pos:'',phone:'',email:'',msg:''}); redrawContacts(next); };
    const addBtn=document.getElementById('clBrAdd');
    if(addBtn) addBtn.onclick=()=>{ c.branches=readBranches(); c.branches.push({id:uid('br'),name:'',address:'',phone:''}); redrawBr(); redrawEq(); };
    const addEq=document.getElementById('clEqAdd');
    if(addEq) addEq.onclick=()=>{ c.equipment=readEquip(); c.equipment.push({id:newEquipmentId(),name:'',model:'',serial:'',branchId:'',note:''}); redrawEq(); };
    const saveBtn=document.getElementById('clSaveMeta');
    const saveBanner=document.getElementById('clSaveBanner');
    if(saveBtn) saveBtn.onclick=async()=>{
      const label = saveBtn.textContent || 'Сохранить';
      saveBtn.disabled = true;
      saveBtn.textContent = 'Сохраняю…';
      if(saveBanner) saveBanner.style.display = 'none';
      let ok = false;
      try{
        c.onContract=!!(document.getElementById('clOnContract')||{}).checked;
        c.branches=readBranches();
        c.equipment=readEquip();
        c.contacts=readContacts();
        ['name'].concat(fields).forEach(k=>{
          const el=document.querySelector('[data-cl-f="'+k+'"]');
          if(el) c[k]=el.value;
        });
        applyInnKpp(c, c.inn);
        const phones=[...new Set([...(c.contacts||[]).map(p=>String(p.phone||'').trim()).filter(Boolean), ...String(c.phone||'').split(/[,;]/).map(s=>s.trim()).filter(Boolean)])];
        if(phones.length) c.phone=phones.join(', ');
        const emails=[...new Set([...(c.contacts||[]).map(p=>String(p.email||'').trim()).filter(Boolean), ...String(c.email||'').split(/[,;]/).map(s=>s.trim()).filter(Boolean)])];
        if(emails.length) c.email=emails.join(', ');
        LOCALDATA.clients[idx]=c;
        const on=!!c.onContract;
        const innN=innDigits(c.inn);
        S.leads.filter(l=>dealVisible(l)&&(l.clientIdx===idx || (innN && innDigits(l.inn)===innN))).forEach(l=>{
          const x=clone(l);
          x.onContract=on; x.skipInvoice=on;
          if(c.name) x.company=c.name;
          if(innN) x.inn=innN;
          if(c.kpp) x.kpp=c.kpp;
          if(innN && x.clientIdx!==idx){ x.clientIdx=idx; x.clientKey=c.inn||c.name; }
          saveLeadData(x);
        });
        ok = await persistClientAt(idx, 'Карточка клиента сохранена в базе');
        if(!saveBtn.isConnected) return;
        if(!ok){
          saveBtn.textContent = label;
          if(saveBanner){
            saveBanner.className = 'banner info';
            saveBanner.style.display = 'block';
            saveBanner.textContent = 'Не удалось записать на сервер. Карточка осталась только в этой вкладке.';
          }
        } else {
          saveBtn.textContent = 'Сохранено ✓';
          if(saveBanner){
            saveBanner.className = 'banner ok';
            saveBanner.style.display = 'block';
            saveBanner.textContent = 'Сохранено: карточка, контакты, филиалы и оборудование записаны в базу клиентов.';
          }
          setTimeout(()=>{ if(saveBtn.isConnected && saveBtn.textContent==='Сохранено ✓') saveBtn.textContent = label; }, 3000);
        }
      }catch(e){
        toast('Не удалось сохранить: '+(e.message||e));
        saveBtn.textContent = label;
      }finally{
        saveBtn.disabled = false;
      }
      scheduleRender({soft:true});
    };
  }
  void mountClientDocs(document.getElementById('sabyHistMount'), inn);
}
function clientModal(i){ openClientCard(i); }
function topicById(id){ return TOPIC[id] || DEAL_TOPICS[DEAL_TOPICS.length-1]; }
function fillTopicTitle(tpl, c){
  return String(tpl||'').replace('{company}', (c&&c.name)||'клиент').replace('{inn}', (c&&c.inn)||'');
}
function previousDealsForClient(c, idx){
  const inn=String(c&&c.inn||'').replace(/\D/g,'');
  const name=fnormClient(c&&c.name||'');
  return S.leads.filter(l=>{
    if(!dealVisible(l)) return false;
    if(idx>=0 && l.clientIdx===idx) return true;
    if(inn && String(l.inn||'').replace(/\D/g,'')===inn) return true;
    if(name && fnormClient(l.company||'')===name) return true;
    return false;
  }).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0)).slice(0,8);
}
let bulkClientsPushChain = Promise.resolve();
async function pushClientsBulkToServer(){
  if(typeof window.__wcbPushBulk!=='function') return false;
  S.clientsSync = 'saving';
  scheduleRender({soft:true});
  try{
    await Promise.race([
      (async()=>{
        await window.__wcbPushBulk('clients', LOCALDATA.clients);
        await window.__wcbPushBulk('meta', LOCALDATA.meta);
      })(),
      new Promise((_, rej)=>setTimeout(()=>rej(new Error('сервер долго не отвечает (90 с)')), 90000)),
    ]);
    S.clientsSync = 'saved';
    return true;
  }catch(e){
    S.clientsSync = 'local';
    toast('CRM на экране, но выгрузка на сервер: '+(e.message||e));
    return false;
  }finally{
    scheduleRender({soft:true});
  }
}
function enqueueClientsBulkPush(){
  bulkClientsPushChain = bulkClientsPushChain.then(()=>pushClientsBulkToServer()).catch(()=>{});
}
async function persistClientAt(idx, toastOk){
  const client = LOCALDATA.clients[idx];
  if(!client) return false;
  // Одна карточка. Полная выгрузка базы в IndexedDB и на сервер держит кнопку на «Сохраняю…».
  if(typeof window.__wcbPushClient!=='function') return persistClients(toastOk, {waitServer:true});
  try{
    await window.__wcbPushClient(idx, client);
  }catch(e){
    toast('CRM не сохранила карточку: '+(e&&e.message||e));
    return false;
  }
  try{ buildClientIndex(); }catch(e){}
  try{ if(toastOk) toast(toastOk); }catch(e){}
  return true;
}
async function persistClients(toastOk, opts){
  opts = opts || {};
  try{ await IDB.put('bulk','clients',LOCALDATA.clients,{localOnly:true}); await IDB.put('bulk','meta',LOCALDATA.meta,{localOnly:true}); }catch(e){}
  buildClientIndex();
  if(opts.waitServer){
    const onServer = await pushClientsBulkToServer();
    if(toastOk) toast(onServer ? toastOk : (toastOk+' (локально, сервер не ответил)'));
    return onServer;
  }
  enqueueClientsBulkPush();
  if(toastOk) toast(toastOk);
  return true;
}
function createLeadFromClient(i){
  const c=LOCALDATA.clients[i]; if(!c) return;
  const prev=previousDealsForClient(c, i);
  const contacts=(c.contacts||[]).slice(0,6);
  const phone0=String(c.phone||'').split(/[,;]/)[0].trim();
  const chOptsHtml=Object.keys(CH).filter(k=>k!=='site').map(k=>`<option value="${k}" ${k==='max'?'selected':''}>${esc(CH[k].n)}</option>`).join('');
  const topicOpts=DEAL_TOPICS.map(t=>`<option value="${t.id}">${esc(t.n)}</option>`).join('');
  openModal(`<h2>Новая сделка</h2>
    <div class="banner info" style="margin-bottom:10px">${esc(c.name||'Клиент')}${c.inn?' · ИНН '+esc(c.inn):''}${clientOnContract(c)?' · <b>на договоре</b>':''}</div>
    <div class="grid2">
      <div class="fld"><label>Тема сделки</label><select id="ndTopic" required>${topicOpts}</select></div>
      <div class="fld"><label>Канал связи с клиентом</label><select id="ndCh">${chOptsHtml}</select></div>
      <div class="fld"><label>Контакт (имя)</label><input id="ndName" value="${esc((contacts[0]&&contacts[0].fio)||c.director||'')}"></div>
      <div class="fld"><label>Телефон</label><input id="ndPhone" value="${esc(phone0||(contacts[0]&&contacts[0].phone)||'')}"></div>
      ${branchSelectHtml(clientBranches(c), '', 'ndBranch', 'Филиалы')}
      <div id="ndEqWrap"><div class="small muted">Оборудование подставится по филиалу.</div></div>
    </div>
    <div class="small muted" style="margin:8px 0">Без темы сделку не создаём — по ней же пойдёт чек-лист менеджеру и шаблон задачи инженеру. Счёт и реализация в процессе идут уже из сделки.</div>
    ${contacts.length?`<div class="box" style="margin:8px 0"><h3>Контакты клиента</h3><div class="small">${contacts.map(p=>`${esc(p.fio||'')}${p.pos?' · '+esc(p.pos):''}${p.phone?' · '+esc(p.phone):''}${p.email?' · '+esc(p.email):''}`).join('<br>')}</div></div>`:''}
    ${prev.length?`<div class="box" style="margin:8px 0"><h3>Раньше по клиенту</h3><div class="small">${prev.map(l=>`${esc(STAGE[l.stage]?STAGE[l.stage].name:l.stage)} · ${esc(l.topicLabel||l.task||l.aiSummary||'Сделка')} · ${fmtD(l.updatedAt||l.createdAt)}`).join('<br>')}</div></div>`:'<div class="small muted" style="margin:8px 0">Раньше сделок по этому клиенту в CRM не было.</div>'}
    <div id="ndAsk" class="box" style="margin:8px 0"></div>
    <div class="mrow"><button class="btn" id="mNo" type="button">Отмена</button><button class="btn pri" id="ndGo" type="button">Создать сделку</button></div>`);
  const paintAsk=()=>{
    $('#ndAsk').innerHTML=clientAskFormHtml($('#ndTopic').value,{});
  };
  $('#ndTopic').onchange=paintAsk; paintAsk();
  mountBranchEquipmentPick({client:c, branchSelId:'ndBranch', eqWrapId:'ndEqWrap', eqSelId:'ndEq'});
  $('#mNo').onclick=closeModal;
  $('#ndGo').onclick=()=>{
    const topicId=$('#ndTopic').value;
    const t=topicById(topicId);
    if(!topicId){ toast('Выберите тему'); return; }
    if(!requireClientAnswers('#ndAsk', topicId)) return;
    const ch=$('#ndCh').value;
    if(!CH[ch]){ toast('Выберите канал'); return; }
    const name=($('#ndName').value||'').trim();
    const phone=($('#ndPhone').value||'').trim();
    let handle='';
    if(!handle){
      if(ch==='base') handle='base:'+(c.inn||i);
      else if(ch==='call' && phone) handle='tel:'+phone.replace(/\D/g,'');
    }
    const l=newLead(ch,{name, company:c.name, phone, handle});
  l.inn=c.inn||''; l.city=c.address||''; l.clientIdx=i; l.clientKey=c.inn||c.name; l.unread=false;
    l.onContract=clientOnContract(c); l.skipInvoice=l.onContract;
    l.branchId=String((($('#ndBranch')||{}).value)||'');
    const branchKey = l.branchId;
    const eq=(equipmentChoicesForBranch(c, branchKey).find(e=>e.id===(($('#ndEq')||{}).value||'')))||null;
    l.equipmentId=eq?eq.id:'';
    l.equipmentLabel=eq?equipmentLabel(eq):'';
  const me=authManagerName();
  const m=teamMemberByName(c.responsible);
  l.owner = me || (m ? m.name : leastLoaded('sales'));
    l.clientAnswers=readClientAnswers('#ndAsk', topicId);
    applyTopicToLead(l, topicId, c.name);
    addMsg(l,'system',`Сделка из базы клиентов: ${c.name} · тема «${t.n}»${l.equipmentLabel?' · '+l.equipmentLabel:''}${l.onContract?' · на договоре (без счёта)':''}`);
    addLog(l,`Сделка из базы · ${t.n} · канал ${CH[ch].n} → ${l.owner}`,'Менеджер');
  closeModal(); saveLead(l); openLead(l.id);
  void maybeCreateEngJobFromLead(l);
  };
}
function leadEngAddress(l){
  const {idx:cIdx, client:cc} = clientForLeadEng(l);
  let address=(l.city||'').trim();
  let objectName='';
  if(cc && l.branchId!=='' && l.branchId!=null){
    const b=branchByKey(cc, l.branchId);
    if(b){
      if((b.address||'').trim()) address=String(b.address).trim();
      objectName=String(b.name||'').trim();
    }
  }
  if(!address && cc) address=String(cc.shopAddress||cc.address||'').trim();
  const clientName=String((cc&&cc.name)||l.company||l.name||'').trim();
  return {clientName, address, objectName, clientIdx:cIdx};
}
function sabyInvoiceSeed(l){
  const items=((l.docs&&l.docs.items)||[]).filter(it=>String(it.name||'').trim());
  if(items.length) return items.map(it=>({name:it.name, unit:it.unit||'шт', qty:it.qty||1, price:it.price||''}));
  return [{name:'', unit:'шт', qty:1, price:''}];
}
function sabyInvoiceRowsHtml(rows){
  return rows.map((it,i)=>`<tr data-inv="${i}">
    <td><input data-inv-k="name" value="${esc(it.name||'')}" placeholder="Позиция" style="width:100%"></td>
    <td><input data-inv-k="qty" value="${esc(it.qty||1)}" style="width:64px;text-align:right"></td>
    <td><input data-inv-k="unit" value="${esc(it.unit||'шт')}" style="width:52px"></td>
    <td><input data-inv-k="price" value="${esc(it.price||'')}" placeholder="0" style="width:90px;text-align:right"></td>
    <td><button type="button" class="btn sm ghost" data-inv-del title="Убрать строку">×</button></td>
  </tr>`).join('');
}
function sabyInvoiceAddRow(table){
  const n=table.querySelectorAll('tr[data-inv]').length;
  if(n>=40){ toast('В счёте не больше 40 позиций'); return; }
  const tr=document.createElement('tr');
  tr.dataset.inv=String(n);
  tr.innerHTML=`<td><input data-inv-k="name" value="" placeholder="Позиция" style="width:100%"></td><td><input data-inv-k="qty" value="1" style="width:64px;text-align:right"></td><td><input data-inv-k="unit" value="шт" style="width:52px"></td><td><input data-inv-k="price" value="" placeholder="0" style="width:90px;text-align:right"></td><td><button type="button" class="btn sm ghost" data-inv-del title="Убрать строку">×</button></td>`;
  table.appendChild(tr);
  const name=tr.querySelector('[data-inv-k="name"]');
  if(name) name.focus();
}
function openSabyInvoice(leadId){
  const l=S.leads.find(x=>x.id===leadId); if(!l) return;
  if(l.skipInvoice||l.onContract){ toast('Клиент на договоре — счёт не выставляем'); return; }
  const meta=leadEngAddress(l);
  const cc=meta.clientIdx>=0?LOCALDATA.clients[meta.clientIdx]:null;
  const inn=innDigits((cc&&cc.inn)||'') || innDigits(l.inn||'');
  const name=meta.clientName||(cc&&cc.name)||l.company||l.name||'';
  if(!inn){ toast('Укажите ИНН покупателя в сделке или карточке клиента'); return; }
  const rows=sabyInvoiceSeed(l);
  const parsedLead=parseInnKpp(l.inn||'');
  const kpp=String((cc&&cc.kpp)||l.kpp||parsedLead.kpp||'').replace(/\D/g,'');
  openModal(`<h2>Счёт в СБИС</h2>
    <div class="small" style="line-height:1.6;margin-bottom:8px"><b>${esc(name||'Покупатель')}</b> · ИНН ${esc(inn)}${kpp?' · КПП '+esc(kpp):''}${meta.address?'<br>'+esc(meta.address):''}</div>
    <div class="small muted" style="margin-bottom:8px">Проверьте позиции. Счёт появится в СБИС в «Документы → Счета» и не уйдёт клиенту, пока его не отправят оттуда.</div>
    <table id="invRows"><tr><th>Позиция</th><th>Кол-во</th><th>Ед.</th><th>Цена</th><th></th></tr>${sabyInvoiceRowsHtml(rows)}</table>
    <div style="margin-top:8px"><button class="btn sm" id="invAdd" type="button">Добавить позицию</button></div>
    <div class="mrow"><button class="btn" id="mNo" type="button">Отмена</button><button class="btn pri" id="invGo" type="button">Создать в СБИС</button></div>`);
  $('#mNo').onclick=closeModal;
  $('#invAdd').onclick=()=>{ const table=$('#invRows'); if(table) sabyInvoiceAddRow(table); };
  $('#invRows').onclick=e=>{
    const btn=e.target.closest('[data-inv-del]');
    if(!btn) return;
    const table=$('#invRows');
    const rows=table.querySelectorAll('tr[data-inv]');
    if(rows.length<=1){ toast('В счёте нужна хотя бы одна строка'); return; }
    btn.closest('tr').remove();
  };
  $('#invGo').onclick=()=>void submitSabyInvoice(leadId, {name, inn, kpp, address:meta.address||''});
}
async function submitSabyInvoice(leadId, buyer){
  const table=$('#invRows'); if(!table) return;
  const items=[...table.querySelectorAll('tr[data-inv]')].map(tr=>{
    const val=k=>(tr.querySelector('[data-inv-k="'+k+'"]')||{}).value||'';
    return {name:String(val('name')).trim(), qty:Number(String(val('qty')).replace(/\s/g,'').replace(',','.'))||1, unit:String(val('unit')).trim()||'шт', price:Number(String(val('price')).replace(/\s/g,'').replace(',','.'))||0};
  }).filter(it=>it.name && it.price>0);
  if(!items.length){ toast('Добавьте позицию с ценой'); return; }
  const btn=$('#invGo'); if(btn) btn.disabled=true;
  const auth=platformAuth();
  if(!auth){ toast('Войдите в офис'); if(btn) btn.disabled=false; return; }
  try{
    const r=await deskFetch('/api/v1/desk/saby/invoices',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        buyer_name:buyer.name||'Покупатель',
        buyer_inn:buyer.inn,
        buyer_kpp:buyer.kpp||'',
        buyer_address:buyer.address||'',
        items,
      }),
    });
    const data=await r.json().catch(()=>({}));
    if(!r.ok){
      const detail=typeof data.detail==='string'?data.detail:(Array.isArray(data.detail)?data.detail.map(x=>x&&x.msg||'').filter(Boolean).join('; '):'');
      toast(detail||data.message||('Счёт не создан ('+r.status+')'));
      if(btn) btn.disabled=false;
      return;
    }
    const l=clone(S.leads.find(x=>x.id===leadId));
    l.docs=l.docs||{tz:'',items:[],note:'',createdAt:now()};
    l.docs.items=items.map(it=>({name:it.name, unit:it.unit, qty:it.qty, price:it.price}));
    l.sabyInvoice={id:data.saby_id||'', number:data.number||'', date:data.date||'', sum:data.sum||'', link:data.link||'', at:now()};
    const label=data.number?('№ '+data.number):'без номера';
    addMsg(l,'system','Счёт в СБИС '+label+(data.sum?' на '+data.sum+' ₽':'')+(data.link?' · '+data.link:''));
    addLog(l,'Счёт отправлен в СБИС: '+label,'Менеджер');
    closeModal();
    saveLead(l,{full:true});
    toast(data.link?'Счёт создан в СБИС':'Счёт записан в СБИС');
  }catch(e){ toast('Ошибка: '+(e.message||e)); if(btn) btn.disabled=false; }
}
function engClientBrief(l, cc, meta){
  const phone=String((cc&&cc.phone)||l.phone||'').split(/[,;]/).map(s=>s.trim()).filter(Boolean).slice(0,3).join(', ');
  const name=meta.clientName||(cc&&cc.name)||l.company||l.name||'';
  const inn=String((cc&&cc.inn)||l.inn||'').replace(/\D/g,'');
  const lines=[];
  if(name) lines.push('<b>'+esc(name)+'</b>'+(inn?' · ИНН '+esc(inn):''));
  if(cc&&cc.director) lines.push('Руководитель: '+esc(cc.director)+(cc.directorPos?' ('+esc(cc.directorPos)+')':''));
  if(phone) lines.push('Тел.: '+esc(phone));
  if(meta.address) lines.push('Адрес: '+esc(meta.address));
  if(meta.objectName) lines.push('Точка: '+esc(meta.objectName));
  if(cc&&cc.responsible) lines.push('Ответственный: '+esc(cc.responsible));
  const gear=[cc&&cc.kassa, cc&&cc.devices, cc&&cc.ofd].map(x=>String(x||'').trim()).filter(Boolean);
  if(gear.length) lines.push('Из карточки: '+esc(gear.join(' · ').slice(0,240)));
  const contacts=((cc&&cc.contacts)||[]).slice(0,3).map(p=>[p.fio,p.pos,p.phone].filter(Boolean).join(' · ')).filter(Boolean);
  if(contacts.length) lines.push('Контакты: '+esc(contacts.join('; ')));
  const on=!!(l.skipInvoice||l.onContract||(cc&&clientOnContract(cc)));
  return {lines, on, phone, name, inn, imported:gear.join(' · ').slice(0,300)};
}
async function postEngJobFromLead(l, opts){
  opts=opts||{};
  const topicId=opts.topicId||((($('#engKind')||{}).value)||(TOPIC[l.topic]?l.topic:'diag'));
  const t=topicById(topicId);
  if(document.getElementById('engBranch')) l.branchId=String((($('#engBranch')||{}).value)||'');
  const meta=leadEngAddress(l);
  const cc=clientForLeadEng(l).client;
  const brief=engClientBrief(l, cc, meta);
  const branchKey = l.branchId || '';
  const branchEq = equipmentChoicesForBranch(cc, branchKey);
  const eqFromField = String((($('#engEqLabel')||{}).value)||'').trim();
  const eqLabel = eqFromField || equipmentLabelsJoin(branchEq) || (l.equipmentLabel||'');
  const eq = branchEq.length === 1 ? branchEq[0] : (branchEq.find(e=>equipmentLabel(e)===eqFromField) || null);
  const title=fillTopicTitle(t.titleTpl,{name:brief.name||meta.clientName||l.company||l.name,inn:brief.inn||l.inn}).slice(0,300);
  const kind=t.engKind||'diagnostics';
  const skip=brief.on;
  const auth=platformAuth();
  if(!auth){ if(!opts.silent) toast('Войдите в офис'); return null; }
  const manual=opts.manualDesc!==undefined?String(opts.manualDesc||'').trim():((($('#engDesc')||{}).value)||'').trim();
  const fromClient=formatClientAnswersBlock(l);
  const director=(cc&&cc.director)?String(cc.director).trim():'';
  const extraNote=[
    director?('Руководитель: '+director):'',
    brief.phone?('Тел.: '+brief.phone):'',
    manual,
  ].filter(Boolean).join('\n');
  const description=[
    fromClient?('Уточнения от клиента:\n'+fromClient):'',
    extraNote,
    leadFilesNote(l),
  ].filter(Boolean).join('\n\n---\n\n').slice(0,4000);
  if(description.length<8){
    if(!opts.silent) toast('Напишите описание или заполните ответы клиента');
    return null;
  }
  try{
    const r=await deskFetch('/api/v1/engineering/jobs',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        card_id:('crm-'+l.id+'-'+Date.now().toString(36)).slice(0,64),
        title,
        kind,
        description,
        client_in_office:false,
        amount:Number(l.budget)||estTotal(l.docs)||0,
        client_name:brief.name||meta.clientName,
        client_inn:brief.inn,
        address:meta.address,
        object_name:eqLabel||meta.objectName,
        skip_invoice:skip,
      }),
    });
    const data=await r.json().catch(()=>({}));
    if(!r.ok){
      if(!opts.silent) toast(data.detail||data.message||('Не удалось создать задачу ('+r.status+')'));
      return null;
    }
    l.engJobId=data.id||'';
    l.engJobs=engJobsOf(l).filter(j=>j.id!==data.id);
    if(data.id) l.engJobs.push({id:data.id, title});
    l.topic=topicId; l.topicLabel=t.n; l.engTitle=title;
    l.skipInvoice=skip; l.onContract=skip||!!l.onContract;
    if(eq){ l.equipmentId=eq.id; l.equipmentLabel=eqLabel; }
    const note=skip?'На договоре — задача без счёта. ':'';
    addMsg(l,'system', note+'Задача инженерии в пуле: '+title+(eqLabel?' · '+eqLabel:'')+(meta.address?' · '+meta.address:''));
    if(!opts.silent) closeModal();
    addLog(l,'Создана задача инженерии: '+title+(skip?' (без счёта)':''),'Менеджер');
    if(skip){
      const has= (l.tasks||[]).some(tk=>!tk.done && /на договоре|счёт не выставля/i.test(tk.title||''));
      if(!has) addTask(l,'Клиент на договоре: счёт не выставлять',30,l.owner||pickMgr(l),true);
    }
    saveLead(l,{full:true});
    if(data.id && leadFiles(l).length){
      const auth=platformAuth();
      if(auth){
        try{
          await deskFetch('/api/v1/desk/crm/leads/'+encodeURIComponent(l.id)+'/files/handoff',{
            method:'POST', headers:platformHeaders(auth),
            body:JSON.stringify({entity_type:'engineering_job', entity_id:data.id}),
          });
        }catch(e){}
      }
    }
    if(!opts.silent) toast(skip?'Задача в пуле · без счёта (договор)':'Задача ушла в пул инженерии');
    return data;
  }catch(e){
    if(!opts.silent) toast('Ошибка: '+(e.message||e));
    return null;
  }
}
async function maybeCreateEngJobFromLead(l){
  if(isDevLead(l)){
    if(!clientAnswersFilled(l)) return;
    if(Array.isArray(l.devTasks) && l.devTasks.length) return;
    const r=await postDevTaskFromLead(l,{silent:true});
    if(r) toast('Задача разработки создана из ответов клиента');
    return;
  }
  const t=TOPIC[l.topic];
  if(!t||!t.engKind) return;
  if(!clientAnswersFilled(l)) return;
  if(l.engJobId) return;
  const r=await postEngJobFromLead(l,{topicId:l.topic, manualDesc:'', silent:true});
  if(r) toast('Задача инженерии создана из ответов клиента');
}
async function postDevTaskFromLead(l, opts){
  opts=opts||{};
  const t=topicById(l.topic);
  const title=fillTopicTitle(t.titleTpl||'{company}', {name:l.company||l.name, inn:l.inn}).slice(0,200);
  const description=[opts.manualDesc, formatClientAnswersBlock(l), (l.requirements||'').trim(), (l.task||'').trim(), leadFilesNote(l)].filter(Boolean).join('\n\n').slice(0,18000);
  if(description.length<8){
    if(!opts.silent) toast('Заполните ответы клиента или суть задачи');
    return null;
  }
  const auth=platformAuth();
  if(!auth){ if(!opts.silent) toast('Войдите в офис'); return null; }
  try{
    saveLeadData(l);
    const saved=await afterLeadSaved(l.id);
    if(saved===false){ if(!opts.silent) toast('Сначала сохраните сделку'); return null; }
    const r=await deskFetch('/api/v1/desk/crm/leads/'+encodeURIComponent(l.id)+'/dev-task',{
      method:'POST', headers:platformHeaders(auth),
      body:JSON.stringify({title, description}),
    });
    const data=await r.json().catch(()=>({}));
    if(!r.ok){
      if(!opts.silent) toast(typeof data.detail==='string'&&data.detail?data.detail:'Не удалось создать задачу разработки');
      return null;
    }
    l.devTasks=Array.isArray(l.devTasks)?l.devTasks.filter(j=>j.id!==data.id):[];
    l.devTasks.push({id:data.id, title:data.title||title, url:data.url||''});
    l.engTitle=title;
    addMsg(l,'system','Задача разработки: '+(data.title||title));
    addLog(l,'Создана задача разработки: '+(data.title||title),'Менеджер');
    saveLead(l,{full:true});
    if(!opts.silent){ closeModal(); toast('Задача ушла в отдел разработки'); }
    return data;
  }catch(e){
    if(!opts.silent) toast('Ошибка: '+(e.message||e));
    return null;
  }
}
async function uploadLeadFiles(leadId, fileList){
  const l=S.leads.find(x=>x.id===leadId); if(!l || !fileList || !fileList.length) return;
  const auth=platformAuth();
  if(!auth){ toast('Войдите в офис'); return; }
  saveLeadData(l);
  const saved=await afterLeadSaved(leadId);
  if(saved===false){ toast('Сначала сохраните сделку'); return; }
  for(const file of [...fileList].slice(0,10)){
    const form=new FormData();
    form.append('file', file);
    try{
      const r=await deskFetch('/api/v1/desk/crm/leads/'+encodeURIComponent(leadId)+'/files',{method:'POST', body:form});
      const data=await r.json().catch(()=>({}));
      if(!r.ok){ toast(typeof data.detail==='string'&&data.detail?data.detail:'Не удалось загрузить файл'); break; }
      l.files=data.files||l.files||[];
    }catch(e){ toast('Не удалось загрузить файл'); break; }
  }
  const jobs=engJobsOf(l);
  const cards=Array.isArray(l.devTasks)?l.devTasks:[];
  for(const job of jobs){
    try{
      await deskFetch('/api/v1/desk/crm/leads/'+encodeURIComponent(leadId)+'/files/handoff',{
        method:'POST', headers:platformHeaders(auth),
        body:JSON.stringify({entity_type:'engineering_job', entity_id:job.id}),
      });
    }catch(e){}
  }
  for(const card of cards){
    try{
      await deskFetch('/api/v1/desk/crm/leads/'+encodeURIComponent(leadId)+'/files/handoff',{
        method:'POST', headers:platformHeaders(auth),
        body:JSON.stringify({entity_type:'task_card', entity_id:card.id}),
      });
    }catch(e){}
  }
  saveLead(l,{full:true});
}
async function deleteLeadFile(leadId, fileId){
  const l=S.leads.find(x=>x.id===leadId); if(!l || !fileId) return;
  const auth=platformAuth();
  if(!auth){ toast('Войдите в офис'); return; }
  try{
    const r=await deskFetch('/api/v1/desk/crm/leads/'+encodeURIComponent(leadId)+'/files/'+encodeURIComponent(fileId),{method:'DELETE', headers:platformHeaders(auth)});
    const data=await r.json().catch(()=>({}));
    if(!r.ok){ toast(typeof data.detail==='string'&&data.detail?data.detail:'Не удалось убрать файл'); return; }
    l.files=data.files||[];
    saveLead(l,{full:true});
  }catch(e){ toast('Не удалось убрать файл'); }
}
function createEngJobFromLead(leadId){
  const l=S.leads.find(x=>x.id===leadId); if(!l) return;
  if(isDevLead(l)){
    const preset=[formatClientAnswersBlock(l), (l.requirements||'').trim(), leadFilesNote(l)].filter(Boolean).join('\n\n');
    openModal(`<h2>Задача в разработку</h2>
      <div class="fld"><label>Описание задачи</label><textarea id="devDesc" rows="6">${esc(preset)}</textarea></div>
      <div class="mrow"><button class="btn" id="mNo" type="button">Отмена</button><button class="btn pri" id="devGo" type="button">В отдел разработки</button></div>`);
    $('#mNo').onclick=closeModal;
    $('#devGo').onclick=async()=>{
      const text=((($('#devDesc')||{}).value)||'').trim();
      if(text) l.requirements=l.requirements||text;
      await postDevTaskFromLead(l,{silent:false, manualDesc:text});
    };
    return;
  }
  const getEngClient=()=>clientForLeadEng(l).client;
  const cc=getEngClient();
  const meta=leadEngAddress(l);
  const branches = clientBranches(cc);
  const initBranch = l.branchId || (branches.length===1 ? branchKey(branches[0], 0) : '');
  const brief=engClientBrief(l, cc, meta);
  const preset=[formatClientAnswersBlock(l), (l.requirements||'').trim()].filter(Boolean).join('\n\n');
  const topicNow=TOPIC[l.topic]?l.topic:'diag';
  const topicOpts=DEAL_TOPICS.map(t=>`<option value="${t.id}" ${t.id===topicNow?'selected':''}>${esc(t.n)}</option>`).join('');
  openModal(`<h2>Задача инженеру</h2>
    <div class="small muted" style="margin-bottom:8px">Клиент и адрес — из карточки. Выберите филиал — поле «Оборудование» заполнится само.</div>
    <div class="box" style="margin-bottom:10px"><div class="small" style="line-height:1.65">${brief.lines.length?brief.lines.join('<br>'):'Карточка клиента не привязана — напишите суть в описании.'}${brief.on?'<br><span class="tag ok">на договоре</span>':''}</div></div>
    <div class="fld"><label>Вид работ</label><select id="engKind">${topicOpts}</select></div>
    ${branchSelectHtml(branches, initBranch, 'engBranch', 'Филиалы')}
    <div id="engEqWrap"></div>
    <div class="fld"><label>Описание задачи</label><textarea id="engDesc" rows="5" placeholder="Что сделать, симптомы, что уже проверили">${esc(preset)}</textarea></div>
    <div class="mrow"><button class="btn" id="mNo" type="button">Отмена</button><button class="btn pri" id="engGo" type="button">В пул задач</button></div>`);
  $('#mNo').onclick=closeModal;
  $('#engGo').onclick=()=>void submitEngJobFromLead(leadId);
  mountBranchEquipmentPick({getClient:getEngClient, branchSelId:'engBranch', eqWrapId:'engEqWrap', eqSelId:'engEqLabel'});
  if(initBranch && !l.branchId){ l.branchId=initBranch; }
  setTimeout(()=>{ const ta=$('#engDesc'); if(ta) ta.focus(); }, 40);
}
async function submitEngJobFromLead(leadId){
  const l=S.leads.find(x=>x.id===leadId); if(!l) return;
  const manual=((($('#engDesc')||{}).value)||'').trim();
  if(manual.length<3 && !formatClientAnswersBlock(l).trim()){
    toast('Напишите описание или ответы клиента в сделке');
    return;
  }
  await postEngJobFromLead(l,{topicId:((($('#engKind')||{}).value)||(TOPIC[l.topic]?l.topic:'diag')), manualDesc:manual, silent:false});
}
function catalogSbisBanner(){
  if(!LOCAL || !ownBase()) return '';
  const sb=LOCALDATA.meta&&LOCALDATA.meta.catalogSbis;
  const wh=sb&&sb.pointName?` (${esc(sb.pointName)})`:'';
  const when=sb&&sb.at?` Последняя синхронизация: ${fmtT(sb.at)}${wh}, ${(sb.total||0).toLocaleString('ru-RU')} поз.`:'';
  return `${when?`<div class="small muted" style="margin-bottom:8px">${when.trim()}</div>`:''}<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px"><button class="btn pri sm" type="button" id="sbisCatalogSync">Синхронизировать со складом Saby</button><button class="btn sm" data-imp-open="catalog">Импорт из файла</button></div>`;
}
function sbisCatalogPointModal(points, savedPointId, onPick){
  const opts=(points||[]).map(p=>`<option value="${p.pointId}"${savedPointId&&+savedPointId===+p.pointId?' selected':''}>${esc(p.name)}</option>`).join('');
  openModal(`<h2>Склад Saby для каталога</h2><div class="small muted" style="margin-bottom:10px">В кабинете несколько точек продаж. Выберите склад офиса (обычно <b>WorldCashbox</b>).</div>
  <select id="sbisPointPick" class="btn" style="width:100%;text-align:left">${opts}</select>
  <div class="mrow"><button class="btn" id="mNo">Отмена</button><button class="btn pri" id="sbisPointGo">Синхронизировать</button></div>`);
  $('#mNo').onclick=closeModal;
  $('#sbisPointGo').onclick=()=>{ const v=+($('#sbisPointPick').value||0); if(!v) return; closeModal(); onPick(v); };
}
async function runSbisCatalogSync(pointId){
  if(!LOCAL || !ownBase()){ toast('Синхронизация Saby доступна только в CRM WorldCashBox'); return; }
  const btn=document.getElementById('sbisCatalogSync');
  if(btn) btn.disabled=true;
  const finish=()=>{ const b=document.getElementById('sbisCatalogSync'); if(b) b.disabled=false; };
  const doSync=async(pid)=>{
    if(btn) btn.disabled=true;
    try{
      toast('Загружаю каталог из Saby…');
      const r=await deskFetch('/api/v1/desk/crm/catalog/sync-sbis',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(pid?{pointId:pid}:{})});
      const raw=await r.text();
      let data={}; try{ data=raw?JSON.parse(raw):{}; }catch(e){ data={}; }
      if(r.status===409){
        const d=data.detail||{};
        const pts=d.points||[];
        if(pts.length){ sbisCatalogPointModal(pts,null,p=>void doSync(p)); return; }
      }
      if(!r.ok){
        const d=data.detail;
        throw new Error(typeof d==='string'?d:(d&&d.message)||(raw&&raw.slice(0,240))||('Ошибка '+r.status));
      }
      let summary=data.summary||null;
      if(data.running){
        for(let i=0;i<90;i++){
          await new Promise(res=>setTimeout(res,2000));
          const sr=await deskFetch('/api/v1/desk/crm/catalog/sync-sbis/status');
          const st=await sr.json().catch(()=>({}));
          if(!sr.ok){ const d=st.detail; throw new Error(typeof d==='string'?d:'Не удалось узнать статус синхронизации'); }
          if(st.running) continue;
          if(st.error) throw new Error(st.error);
          summary=st.summary||{};
          break;
        }
        if(!summary) throw new Error('Синхронизация ещё идёт. Обновите каталог через минуту.');
      }
      const auth=platformAuth();
      await hydrateBulk(auth);
      render();
      const s=summary||{};
      toast(`Каталог обновлён: ${(s.total||0).toLocaleString('ru-RU')} поз.${s.pointName?` (${s.pointName})`:''}, новых ${s.new||0}`);
    }catch(err){ toast(err.message||String(err), 12000); }
    finally{ finish(); }
  };
  return doSync(pointId||null);
}
function viewCatalog(){
  const all=Array.isArray(LOCALDATA.catalog)?LOCALDATA.catalog:[], meta=LOCALDATA.meta.catalog;
  if(!all.length) return `<div class="panel"><h2>Каталог пуст</h2>${catalogSbisBanner()}<div class="small" style="line-height:1.6;margin-bottom:10px">Либо синхронизируйте склад Saby кнопкой выше, либо выгрузите номенклатуру в XLSX/CSV и загрузите файл. После этого ИИ-подбор и сметы будут подставлять ваши цены и артикулы.</div></div>`;
  const groups=[...new Set(all.map(c=>c.group).filter(Boolean))].sort();
  let list = F.cat_q ? catalogSearch(F.cat_q, 20000) : all.map((c,i)=>({c,i}));
  if(F.cat_group) list=list.filter(x=>x.c.group===F.cat_group || String(x.c.group||'').startsWith(F.cat_group+' /'));
  if(F.cat_price) list=list.filter(x=>F.cat_price==='with'?(x.c.price>0):!(x.c.price>0));
  if(F.cat_stock) list=list.filter(x=>F.cat_stock==='in'?(x.c.stock>0):!(x.c.stock>0));
  if(F.cat_min) list=list.filter(x=>(x.c.price||0)>=+F.cat_min);
  if(F.cat_max) list=list.filter(x=>(x.c.price||0)<=+F.cat_max);
  if(F.cat_sort) list=list.slice().sort((a,b)=>F.cat_sort==='pa'?(a.c.price||0)-(b.c.price||0):F.cat_sort==='pd'?(b.c.price||0)-(a.c.price||0):F.cat_sort==='st'?(b.c.stock||0)-(a.c.stock||0):a.c.name.localeCompare(b.c.name,'ru'));
  const per=100, pages=Math.max(1,Math.ceil(list.length/per)); if(CAT_PAGE>=pages) CAT_PAGE=0;
  const via=meta&&meta.via==='sbis_sync'?'склад Saby':(meta&&meta.file?`«${esc(meta.file)}»`:'');
  return `<div class="banner info">${all.length.toLocaleString('ru-RU')} позиций${via?` (${via}, ${fmtT(meta.at)})`:''}. <button class="btn sm" type="button" id="sbisCatalogSync">Обновить из Saby</button> <a href="#" data-imp-open="catalog">Импорт из файла</a></div>
  ${fbar([['q','q','Название, артикул, раздел, тип товара или услуги…'],['s','group','Все разделы',groups.map(g=>[g,g])],['s','price','Цена: любая',[['with','С ценой'],['without','Без цены']]],['s','stock','Остаток: любой',[['in','В наличии'],['zero','Нет в наличии']]],['n','min','Цена от'],['n','max','Цена до'],['s','sort','Сортировка',[['name','По названию'],['pa','Сначала дешёвые'],['pd','Сначала дорогие'],['st','По остатку']]]],'cat_')}
  <div class="panel"><h2>Найдено: ${list.length.toLocaleString('ru-RU')}</h2><table><tr><th>Наименование</th><th>Артикул</th><th>Группа</th><th>Ед.</th><th class="num">Остаток</th><th class="num">Цена</th></tr>
  ${list.slice(CAT_PAGE*per,(CAT_PAGE+1)*per).map(({c})=>`<tr><td>${esc(c.name)}</td><td class="small">${esc(c.sku||'')}</td><td class="small">${esc(c.group||'')}</td><td class="small">${esc(c.unit||'')}</td><td class="num">${c.stock!==undefined?c.stock:''}</td><td class="num"><b>${c.price?money(c.price):'—'}</b></td></tr>`).join('')}</table>
  <div style="display:flex;gap:8px;align-items:center;margin-top:10px"><button class="btn sm" data-catpage="-1" ${CAT_PAGE?'':'disabled'}>←</button><span class="small muted">Стр. ${CAT_PAGE+1} из ${pages}</span><button class="btn sm" data-catpage="1" ${CAT_PAGE<pages-1?'':'disabled'}>→</button></div></div>`;
}
function catalogPickModal(leadId){
  const groups=[...new Set((LOCALDATA.catalog||[]).map(c=>c.group).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
  openModal(`<h2>Добавить позицию из каталога</h2>
    <input id="cpQ" class="btn" style="width:100%;text-align:left" placeholder="Название, артикул, раздел или тип">
    <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap">
      <select id="cpGroup" class="btn sm" style="flex:1;min-width:160px"><option value="">Все разделы</option>${groups.map(g=>`<option value="${esc(g)}">${esc(g)}</option>`).join('')}</select>
      <select id="cpStock" class="btn sm"><option value="">Остаток: любой</option><option value="in">В наличии</option><option value="zero">Нет в наличии</option></select>
    </div>
    <div id="cpRes" style="margin-top:10px;max-height:50vh;overflow:auto"></div>
    <div class="mrow"><button class="btn" id="mNo">Закрыть</button></div>`);
  $('#mNo').onclick=closeModal;
  const draw=()=>{
    const q=($('#cpQ')||{}).value||'';
    const group=($('#cpGroup')||{}).value||'';
    const stock=($('#cpStock')||{}).value||'';
    let r=q ? catalogSearch(q, 400) : (LOCALDATA.catalog||[]).map((c,i)=>({c,i,score:0}));
    if(group) r=r.filter(x=>x.c.group===group || String(x.c.group||'').startsWith(group+' /'));
    if(stock) r=r.filter(x=>stock==='in'?(Number(x.c.stock)>0):!(Number(x.c.stock)>0));
    r=r.slice(0,40);
    $('#cpRes').innerHTML = r.length? `<table>${r.map(({c,i})=>`<tr style="cursor:pointer" data-cp-add="${i}"><td>${esc(c.name)}<div class="small muted">${esc([c.sku,c.group,c.type].filter(Boolean).join(' · '))}</div></td><td class="small">${esc(catalogStockLabel(c))}</td><td class="num"><b>${c.price?money(c.price):'—'}</b></td></tr>`).join('')}</table>` : '<div class="small muted">Ничего не найдено</div>';
    crmRoot().querySelectorAll('[data-cp-add]').forEach(tr=>tr.onclick=()=>{ const c=LOCALDATA.catalog[+tr.dataset.cpAdd]; const l=clone(S.leads.find(x=>x.id===leadId)); l.docs=l.docs||{tz:'',items:[],note:'',createdAt:now()}; l.docs.items.push({name:c.name,unit:c.unit||'шт',qty:1,price:Number(c.price)||0,sku:c.sku||'',fromCatalog:true}); saveLead(l); toast('Добавлено: '+c.name+(Number(c.stock)>0?'':' · нет на складе')); });
  };
  $('#cpQ').oninput=draw;
  $('#cpGroup').onchange=draw;
  $('#cpStock').onchange=draw;
  draw(); setTimeout(()=>$('#cpQ').focus(),50);
}
let REMOVE_PLAN=null;
function removalPlan(rows){
  const det=detectHeader(rows,{name:MAP_CLIENTS.name, inn:MAP_CLIENTS.inn});
  const inns=new Set(), names=new Set();
  let fileRows=0;
  for(let r=det.headerRow+1;r<rows.length;r++){
    const row=rows[r]; if(!row||!row.some(x=>String(x||'').trim())) continue;
    fileRows++;
    const inn=det.mapping.inn!==undefined?String(row[det.mapping.inn]||'').replace(/\D/g,''):'';
    const name=det.mapping.name!==undefined?String(row[det.mapping.name]||'').trim():'';
    if(inn.length===10||inn.length===12) inns.add(inn);
    else if(name) names.add(fnorm(name));
  }
  const nameHits=new Map();
  LOCALDATA.clients.forEach(c=>{ const n=fnorm(c.name); if(n) nameHits.set(n,(nameHits.get(n)||0)+1); });
  const inBase=new Set(LOCALDATA.clients.map(c=>String(c.inn||'').replace(/\D/g,'')).filter(v=>v.length===10||v.length===12));
  let innMissing=0; inns.forEach(inn=>{ if(!inBase.has(inn)) innMissing++; });
  const ambiguous=[...names].filter(n=>(nameHits.get(n)||0)>1).length;
  const examples=[];
  let will=0;
  LOCALDATA.clients.forEach(c=>{
    const inn=String(c.inn||'').replace(/\D/g,'');
    const n=fnorm(c.name);
    const hit=(inn.length===10||inn.length===12)&&inns.has(inn) || (n&&names.has(n)&&nameHits.get(n)===1);
    if(!hit) return;
    will++;
    if(examples.length<5) examples.push(c.name||inn);
  });
  return {fileRows, inns, names, nameHits, will, innMissing, ambiguous, examples};
}
function relinkClientsOnLeads(){
  buildClientIndex();
  const byName=new Map();
  LOCALDATA.clients.forEach((c,i)=>{
    const n=fnorm(c.name); if(!n) return;
    if(!byName.has(n)) byName.set(n,i); else byName.set(n,-1);
  });
  S.leads.forEach(l=>{
    if(!(l.clientIdx>=0) && !l.clientKey && !l.inn) return;
    let i=-1;
    const inn=String(l.inn||'').replace(/\D/g,'');
    const keyInn=String(l.clientKey||'').replace(/\D/g,'');
    if((inn.length===10||inn.length===12) && CLIENT_BY_INN.has(inn)) i=CLIENT_BY_INN.get(inn);
    else if((keyInn.length===10||keyInn.length===12) && CLIENT_BY_INN.has(keyInn)) i=CLIENT_BY_INN.get(keyInn);
    else { const n=fnorm(l.clientKey||''); if(n&&byName.has(n)&&byName.get(n)>=0) i=byName.get(n); }
    const prev=l.clientIdx>=0?l.clientIdx:-1;
    if(prev===i) return;
    l.clientIdx=i; l.updatedAt=now();
    if(!S.db||S.readOnly) return;
    pending[l.id]=clone(l);
    writeChain[l.id]=(writeChain[l.id]||Promise.resolve()).then(async()=>{
      const body=pending[l.id]; if(!body) return; delete pending[l.id];
      const data={...body}; delete data.id;
      try{ await S.db.collection('leads').doc(l.id).set(data); }
      catch(e){ handleWriteErr(e); }
    });
  });
}
function removeClientsModal(){
  if(!LOCALDATA.clients.length){ toast('Клиентская база пуста'); return; }
  REMOVE_PLAN=null;
  openModal(`<h2>Удалить клиентов по файлу</h2>
  <div class="banner info" style="margin-bottom:10px">Файл — это список тех, кого убрать из базы. Совпадение идёт по ИНН. Сделки этих клиентов остаются.</div>
  <input type="file" id="rmFile" accept=".xlsx,.csv,.txt" class="btn" style="width:100%">
  <div id="rmBody" style="margin-top:10px"></div>
  <div class="mrow"><button class="btn" id="mNo">Отмена</button><button class="btn" id="rmGo" disabled style="background:var(--bad);border-color:var(--bad);color:#fff">Удалить из базы</button></div>`);
  $('#mNo').onclick=closeModal;
  $('#rmFile').onchange=async e=>{
    const f=e.target.files[0]; if(!f) return;
    $('#rmBody').innerHTML='<div class="small muted busy">Читаю файл…</div>';
    $('#rmGo').disabled=true;
    try{
      const rows=await readTable(f);
      REMOVE_PLAN=removalPlan(rows);
      REMOVE_PLAN.fileName=f.name;
      const p=REMOVE_PLAN;
      $('#rmBody').innerHTML=`<div class="small" style="line-height:1.6">В файле: <b>${p.fileRows.toLocaleString('ru-RU')}</b><br>Найдено в базе и будет удалено: <b>${p.will.toLocaleString('ru-RU')}</b><br>В файле есть, в базе нет: ${p.innMissing.toLocaleString('ru-RU')}<br>Строки без ИНН с одинаковым названием, их не трогаем: ${p.ambiguous}</div>${p.examples.length?`<div class="small muted" style="margin-top:8px">Например: ${p.examples.map(esc).join(', ')}</div>`:''}`;
      $('#rmGo').disabled=!p.will;
      $('#rmGo').textContent=p.will?`Удалить ${p.will.toLocaleString('ru-RU')} из базы`:'Удалить из базы';
    }catch(err){ $('#rmBody').innerHTML=`<div class="banner">Не удалось прочитать файл: ${esc(err.message||err)}</div>`; }
  };
  $('#rmGo').onclick=async()=>{
    const p=REMOVE_PLAN; if(!p||!p.will) return;
    $('#rmGo').disabled=true;
    const before=LOCALDATA.clients.length;
    LOCALDATA.clients=LOCALDATA.clients.filter(c=>{
      const inn=String(c.inn||'').replace(/\D/g,'');
      const n=fnorm(c.name);
      if((inn.length===10||inn.length===12)&&p.inns.has(inn)) return false;
      if(n&&p.names.has(n)&&p.nameHits.get(n)===1) return false;
      return true;
    });
    const removed=before-LOCALDATA.clients.length;
    LOCALDATA.meta={...LOCALDATA.meta, clients:{...(LOCALDATA.meta.clients||{}), count:LOCALDATA.clients.length, removed, removedFile:p.fileName, removedAt:Date.now()}};
    relinkClientsOnLeads();
    let serverErr=null;
    try{ await IDB.put('bulk','clients',LOCALDATA.clients,{localOnly:true}); await IDB.put('bulk','meta',LOCALDATA.meta,{localOnly:true}); }catch(e){}
    try{
      if(typeof window.__wcbPushBulk==='function'){
        await window.__wcbPushBulk('clients', LOCALDATA.clients);
        await window.__wcbPushBulk('meta', LOCALDATA.meta);
      }
    }catch(e){ serverErr=e; }
    REMOVE_PLAN=null; closeModal(); render();
    toast(serverErr?`Убрано ${removed.toLocaleString('ru-RU')}, но CRM не сохранила: ${(serverErr.message||serverErr)}`:`Удалено клиентов: ${removed.toLocaleString('ru-RU')}. Осталось ${LOCALDATA.clients.length.toLocaleString('ru-RU')}`);
  };
}
document.addEventListener('click',e=>{
  const io=e.target.closest('[data-imp-open]'); if(io){ e.preventDefault(); importModal(io.dataset.impOpen); return; }
  if(e.target.closest('[data-cl-remove]')){ removeClientsModal(); return; }
  if(e.target.closest('[data-party-add]')){ addFoundParty(false); return; }
  if(e.target.closest('[data-party-deal]')){ addFoundParty(true); return; }
  const docBtn=e.target.closest('[data-saby-doc]'); if(docBtn){ e.preventDefault(); e.stopPropagation(); openSabyDocModal(docBtn.dataset.sabyDoc); return; }
  const tabBtn=e.target.closest('[data-client-tab]'); if(tabBtn){
    e.preventDefault(); e.stopPropagation();
    const wrap=tabBtn.closest('.client-docs');
    const inn=tabBtn.dataset.sabyInn||(wrap&&wrap.dataset.sabyInn)||'';
    const data=SABY_HIST_CACHE[inn]||{items:[], configured:true};
    if(wrap) wrap.outerHTML=renderClientDocsHtml(data, inn, tabBtn.dataset.clientTab);
    return;
  }
  if(e.target.id==='sabySyncAllRefresh'){ e.preventDefault(); void refreshSabySyncAllPanel(); return; }
  if(e.target.id==='sabySyncAllStart'){
    e.preventDefault();
    const headers=sabyAuthHeaders(); if(!headers){ toast('Войдите в офис'); return; }
    e.target.disabled=true;
    deskFetch('/api/v1/desk/saby/history/sync-all',{method:'POST',headers}).then(async r=>{
      const data=await r.json().catch(()=>({}));
      if(!r.ok) throw new Error(_sabyErr(data, r.status));
      toast(data.started?'Выгрузка запущена':(data.message||'Уже выполняется'));
      void refreshSabySyncAllPanel();
    }).catch(err=>toast(err.message||String(err))).finally(()=>{ e.target.disabled=false; });
    return;
  }
  const openCli=e.target.closest('[data-open-client]'); if(openCli){ e.preventDefault(); e.stopPropagation(); openClientCardForLead(openCli.dataset.openClient); return; }
  const cl=e.target.closest('[data-client-lead]'); if(cl){ e.stopPropagation(); createLeadFromClient(+cl.dataset.clientLead); return; }
  const cardOpen=e.target.closest('[data-client-card]'); if(cardOpen){ e.preventDefault(); e.stopPropagation(); openClientCard(+cardOpen.dataset.clientCard); return; }
  const innOpen=e.target.closest('[data-client-inn]'); if(innOpen){ e.preventDefault(); e.stopPropagation(); openClientCard({inn:innOpen.dataset.clientInn, name:innOpen.dataset.clientName||''}); return; }
  const nameOpen=e.target.closest('[data-client-name]:not([data-client-inn]):not([data-client-card])'); if(nameOpen){ e.preventDefault(); e.stopPropagation(); openClientCard({name:nameOpen.dataset.clientName||''}); return; }
  const cr=e.target.closest('[data-client]'); if(cr){ openClientCard(+cr.dataset.client); return; }
  const cp=e.target.closest('[data-clpage]'); if(cp){ CL_PAGE+=+cp.dataset.clpage; render(); return; }
  const kp=e.target.closest('[data-catpage]'); if(kp){ CAT_PAGE+=+kp.dataset.catpage; render(); return; }
  const pick=e.target.closest('[data-cat-pick]'); if(pick){ catalogPickModal(pick.dataset.catPick); return; }
  if(e.target.id==='bkExport'){ backupExport(); return; }
  if(e.target.id==='innExport'){ exportInnList(); return; }
  if(e.target.id==='sabySync'){ sabySyncModal(); return; }
  if(e.target.id==='sbisCatalogSync'){ e.preventDefault(); void runSbisCatalogSync(); return; }
  if(e.target.id==='enrichImp'){ enrichModal(); return; }
  if(e.target.id==='ctImp'){ contactsModal(); return; }
  if(e.target.id==='bkImport'){ backupImport(); return; }
}, true);
let searchT=null;
document.addEventListener('input',e=>{
  if(e.target.id==='clQ'||e.target.id==='catQ'){ const id=e.target.id, v=e.target.value, pos=e.target.selectionStart; clearTimeout(searchT); searchT=setTimeout(()=>{ if(id==='clQ'){CL_Q=v;CL_PAGE=0;} else {CAT_Q=v;CAT_PAGE=0;} render(); const el=byId(id); if(el){ el.focus(); el.setSelectionRange(pos,pos);} },250); }
});
document.addEventListener('change',e=>{
  if(e.target.id==='clResp'){ CL_RESP=e.target.value; CL_PAGE=0; render(); }
  if(e.target.id==='catG'){ CAT_G=e.target.value; CAT_PAGE=0; render(); }
});


/* ============================ FILTERS ============================ */
const F = (()=>{ try{ return JSON.parse(localStorage.getItem('wcb_filters')||'{}')||{}; }catch(e){ return {}; } })();
function setF(k,v){ if(v===''||v==null) delete F[k]; else F[k]=v; try{ localStorage.setItem('wcb_filters',JSON.stringify(F)); }catch(e){} }
const fnorm = s=>String(s||'').toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/g,' ').trim();
const PERIODS=[['','За всё время'],['today','Сегодня'],['7','7 дней'],['30','30 дней'],['90','90 дней'],['365','Год']];
function inPeriod(ts,p){ if(!p) return true; const t=now(); if(p==='today'){ const d=new Date(t); d.setHours(0,0,0,0); return (ts||0)>=d.getTime(); } return (ts||0)>=t-(+p)*DAY; }
function ownerOpts(){ const names=team().filter(m=>m.active!==false&&m.routing!=='none').map(m=>m.name).sort((a,b)=>a.localeCompare(b,'ru')); return [['none','— Не назначен —'],...names.map(n=>[n,n])]; }
function dirOpts(){ return [...DIRS.map(d=>[d,d]),['none','— Без направления —']]; }
function chOpts(){ return Object.entries(CH).map(([k,v])=>[k,v.n]); }
function stageOpts(){ return STAGES.map(s=>[s.id,s.name]); }
const FLAG_OPTS=[['attention','Требуют внимания'],['hand','Ждут руководителя'],['unread','Непрочитанные'],['overdue','С просроченными задачами'],['ai','Автоответ'],['client','Клиенты из базы Saby'],['nobudget','Без бюджета'],['hot','Горячие (скоринг ≥ 70)'],['closed','Закрытые']];
const overdue = l=>(l.tasks||[]).some(t=>!t.done&&t.due<now());
function leadText(l){ return fnorm([l.name,l.company,l.phone,l.inn,l.task,l.city,l.handle,l.businessType,l.requirements,l.aiSummary].join(' ')); }
function normPerson(s){ return String(s||'').trim().toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' '); }
function personMatch(a,b){
  const x=normPerson(a), y=normPerson(b);
  if(!x||!y) return false;
  return x===y || x.startsWith(y+' ') || y.startsWith(x+' ');
}
function seesAllDeals(){
  const auth=platformAuth()||{};
  const role=String(auth.role||'');
  if(role==='owner'||role==='admin') return true;
  const me=String(auth.full_name||'').trim();
  const row=team().find(m=>personMatch(m.name, me) || (auth.user_id && m.id===auth.user_id));
  return !!(row && row.routing==='head');
}
function dealVisible(l){
  if(!l || seesAllDeals()) return true;
  const holder=String(l.takenBy||'').trim();
  if(!holder) return true;
  return personMatch(holder, (platformAuth()||{}).full_name||'');
}
function leadPass(l,pfx){
  if(!dealVisible(l)) return false;
  const g=k=>F[pfx+k]||'';
  const dir=g('dir'); if(dir && (dir==='none' ? !!l.direction : l.direction!==dir)) return false;
  const ow=g('owner'); if(ow && (ow==='none' ? !!l.owner : l.owner!==ow)) return false;
  if(g('ch') && l.channel!==g('ch')) return false;
  if(g('stage') && l.stage!==g('stage')) return false;
  if(g('period') && !inPeriod(l.createdAt,g('period'))) return false;
  const fl=g('flag');
  if(pfx==='p_'){
    const closed=l.stage==='won'||l.stage==='lost';
    const wantClosed=fl==='closed' || g('closed')==='1' || !!String(g('q')||'').trim();
    if(fl==='closed' && !closed) return false;
    if(closed && !wantClosed) return false;
  }
  if(fl==='attention' && !(l.handoff||l.unread||overdue(l))) return false;
  if(fl==='hand' && !l.handoff) return false;
  if(fl==='unread' && !l.unread) return false;
  if(fl==='overdue' && !overdue(l)) return false;
  if(fl==='ai' && !(l.autopilot&&S.settings.autopilot)) return false;
  if(fl==='client' && !(l.clientIdx>=0)) return false;
  if(fl==='nobudget' && (Number(l.budget)||estTotal(l.docs))) return false;
  if(fl==='hot' && (l.score||0)<70) return false;
  const q=g('q'); if(q){ const qn=fnorm(q), qd=q.replace(/\D/g,''); if(!leadText(l).includes(qn) && !(qd.length>=4 && (String(l.phone||'').replace(/\D/g,'')+' '+(l.inn||'')).includes(qd))) return false; }
  return true;
}
function fbar(fields, pfx){
  const active = fields.some(f=>F[pfx+f[1]]);
  const nSel = fields.filter(f=>f[0]!=='q' && F[pfx+f[1]]).length;
  return `<div class="fbar ${OPEN_F[pfx]?'open':''}">${fields.map(([type,key,label,opts])=>{
    const k=pfx+key, v=F[k]||'';
    if(type==='q') return `<input class="btn fq" data-flt="${k}" placeholder="${esc(label)}" value="${esc(v)}">`;
    if(type==='n') return `<input type="number" min="0" class="btn fn" data-flt="${k}" placeholder="${esc(label)}" value="${esc(v)}">`;
    return `<select class="btn ${v?'fon':''}" data-flt="${k}" title="${esc(label)}"><option value="">${esc(label)}</option>${(opts||[]).map(([ov,on])=>`<option value="${esc(ov)}" ${String(v)===String(ov)?'selected':''}>${esc(on)}</option>`).join('')}</select>`;
  }).join('')}${fields.some(f=>f[0]!=='q')?`<button class="btn sm ftoggle ${nSel?'pri':''}" data-ftoggle="${pfx}">Фильтры${nSel?' ('+nSel+')':''}</button>`:''}${active?`<button class="btn sm ghost" data-flt-reset="${pfx}">Сбросить</button>`:''}</div>`;
}
function resetPages(k){ try{ if(k.startsWith('cl_')) CL_PAGE=0; if(k.startsWith('cat_')) CAT_PAGE=0; }catch(e){} }
let fltT=null;
document.addEventListener('input',e=>{
  const k=e.target.dataset&&e.target.dataset.flt; if(!k||e.target.tagName==='SELECT') return;
  const v=e.target.value; let pos=null; try{ pos=e.target.selectionStart; }catch(_){}
  clearTimeout(fltT); fltT=setTimeout(()=>{ setF(k,v); resetPages(k); render(); const el=crmRoot().querySelector(`[data-flt="${k}"]`); if(el){ el.focus(); try{ if(pos!=null) el.setSelectionRange(pos,pos); }catch(_){} } },250);
});
document.addEventListener('change',e=>{ const k=e.target.dataset&&e.target.dataset.flt; if(!k||e.target.tagName!=='SELECT') return; setF(k,e.target.value); resetPages(k); render(); });
document.addEventListener('click',e=>{ const r=e.target.closest('[data-flt-reset]'); if(!r) return; const p=r.dataset.fltReset; Object.keys(F).filter(k=>k.startsWith(p)).forEach(k=>setF(k,'')); resetPages(p); render(); });

/* ============================ PLATFORM ============================ */
function partyBox(l){
  const p=l.party;
  if(!p || !p.inn) return '';
  if(!p.found) return `<div class="box"><h3>По ИНН</h3><div class="small muted">${esc(p.error||p.kind_label||'Не найден')}</div></div>`;
  const src=p.source==='dadata'?'DaData':p.source==='registry'?'реестр':'ФНС';
  const npd=String(p.inn||'').length===12?(p.self_employed===true?'Самозанятый: да<br>':p.self_employed===false?'Самозанятый: нет<br>':'Самозанятый: ФНС не ответила<br>'):'';
  return `<div class="box"><h3>По ИНН · ${esc(p.kind_label||'')}</h3><div class="small" style="line-height:1.6"><b>${esc(p.name||'')}</b><br>${p.ogrn?'ОГРН '+esc(p.ogrn)+'<br>':''}${p.kpp?'КПП '+esc(p.kpp)+'<br>':''}${p.director?esc(p.director)+'<br>':''}${p.address?esc(p.address)+'<br>':''}${p.status?esc(p.status)+'<br>':''}${npd}<span class="muted">${src}</span></div></div>`;
}
function ensureParty(l){
  const inn=innDigits(l&&l.inn||'');
  if(!inn) return;
  if(l.party && String(l.party.inn||'').replace(/\D/g,'')===inn) return;
  if(!platformAuth()) return;
  const key=l.id+':'+inn;
  if(ensureParty.busy===key) return;
  ensureParty.busy=key;
  lookupParty(l);
}
async function lookupParty(l){
  applyInnKpp(l, l&&l.inn);
  const inn=innDigits(l.inn||'');
  if(!inn) return;
  const auth=platformAuth();
  if(!auth) return;
  try{
    const r=await deskFetch('/api/v1/desk/party/by-inn',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth.access_token,'X-Org-Id':auth.org_id},body:JSON.stringify({inn})});
    if(!r.ok) return;
    const p=await r.json();
    l.party=p;
    if(p.found && p.name) l.company=p.name;
    if(p.found && p.director && !l.decisionMaker) l.decisionMaker=p.director;
    if(p.found && p.address && !l.city) l.city=p.address;
    addLog(l, p.found ? `По ИНН ${inn}: ${p.kind_label} ${p.name}` : `ИНН ${inn}: ${p.kind_label||'не найден'}`, 'ai');
    saveLead(l);
    if(S.openId===l.id) mountWorkspace(l.id);
  }catch(e){}
}
let PLATFORM_AUTH = null;
function platformAuth(){ return PLATFORM_AUTH; }
function deskNotifyRealization(d){
  const me=String((platformAuth()||{}).full_name||'').trim().toLowerCase().replace(/ё/g,'е');
  const owner=String(d&&d.owner||'').trim().toLowerCase().replace(/ё/g,'е');
  if(!me || me!==owner || typeof Notification==='undefined') return;
  const real=d.sabyRealization||{};
  const body=[d.company||d.name||'', real.number?('№ '+real.number):'', real.sum?(real.sum+' ₽'):''].filter(Boolean).join(' · ');
  const show=()=>{ try{ new Notification('Реализация проведена в СБИС',{body}); }catch(e){} };
  if(Notification.permission==='granted') show();
  else if(Notification.permission==='default') Notification.requestPermission().then(p=>{ if(p==='granted') show(); });
}
async function loadPlatformAuth(){
  try{
    const r = await deskFetch('/api/v1/desk/session');
    if(!r.ok){ PLATFORM_AUTH = null; return null; }
    const s = await r.json();
    PLATFORM_AUTH = {access_token:'office', org_id:s.org_id||'', org_slug:s.org_slug||'', full_name:s.full_name||'', role:s.role||'', user_id:s.user_id||''};
    return PLATFORM_AUTH;
  }catch(e){ PLATFORM_AUTH = null; return null; }
}
function makePlatformDb(auth, initialLeads, initialSettings){
  const api = '';
  const leads = new Map(Object.entries(initialLeads||{}));
  let settings = initialSettings||null;
  const subsL=[], subsS=[];
  const headers = ()=>({'Content-Type':'application/json', Authorization:'Bearer '+auth.access_token, 'X-Org-Id':auth.org_id});
  const snapL = ()=>({metadata:{fromCache:false,hasPendingWrites:false}, docs:[...leads.entries()].map(([id,d])=>({id, exists:true, data:()=>d}))});
  const snapS = ()=>({exists:!!settings, data:()=>settings, metadata:{fromCache:false}});
  const emitL = ()=>setTimeout(()=>subsL.forEach(cb=>cb(snapL())),0);
  const emitS = ()=>setTimeout(()=>subsS.forEach(cb=>cb(snapS())),0);
  async function send(path, method, body){
    const r = await deskFetch(api+path, {method, headers:headers(), body: body==null?undefined:JSON.stringify(body)});
    if(r.status===401) throw {code:'invalid_argument', message:'Войдите в Desk'};
    if(!r.ok){
      const raw=await r.text();
      let message=raw.slice(0,240);
      try{ const data=JSON.parse(raw); if(typeof data.detail==='string' && data.detail) message=data.detail; }catch(err){}
      throw {message: message||('Ошибка '+r.status)};
    }
    return r.status===204 ? null : r.json().catch(()=>null);
  }
  async function pullLeadSnapshot(){
    try{
      const r = await deskFetch('/api/v1/desk/crm/snapshot', {headers: headers()});
      if(!r.ok) return;
      const snap = await r.json();
      const incoming = snap.leads || {};
      let changed = false;
      for(const [id, d] of Object.entries(incoming)){
        if(pending[id]) continue;
        const prev = leads.get(id);
        const becamePaid = !!(d && d.sabyInvoice && d.sabyInvoice.paid) && !(prev && prev.sabyInvoice && prev.sabyInvoice.paid);
        const stageNow = (prev && prev.stage) || (d && d.stage);
        if(becamePaid && EARLY_STAGES.includes(stageNow)){
          const local = clone(d);
          local.stage = stageNow;
          leads.set(id, local);
          changed = true;
          moveStage(local, 'deploy', 'СБИС').then(()=>saveLead(local,{full:true}));
          continue;
        }
        const mark = row => {
          const sig = (row && row.messages || []).map(m=>m && (m.id+':'+(m.from||'')+':'+(m.files?m.files.length:0))).join(',');
          const real = row && row.sabyRealization && row.sabyRealization.id || '';
          const paid = row && row.sabyInvoice && row.sabyInvoice.paid ? '1' : '0';
          const grp = row && row.baobabGroup && row.baobabGroup.chatId || '';
          return sig+'|'+real+'|'+paid+'|'+(row&&row.stage||'')+'|'+grp;
        };
        if(prev && d && d.sabyRealization && d.sabyRealization.id && d.sabyRealization.id!==(prev.sabyRealization&&prev.sabyRealization.id||'')) deskNotifyRealization(d);
        if(!prev || mark(prev) !== mark(d)){ leads.set(id, d); changed = true; }
      }
      if(changed) emitL();
    }catch(e){}
  }
  window.__wcbPullLeads = pullLeadSnapshot;
  if(window.__wcbLeadPoll) clearInterval(window.__wcbLeadPoll);
  window.__wcbLeadPoll = setInterval(pullLeadSnapshot, 20000);
  return {
    collection(){ return {
      doc(id){ return {
        async set(d){ leads.set(id,d); await send('/api/v1/desk/crm/leads/'+encodeURIComponent(id),'PUT',d); emitL(); },
        async delete(){ leads.delete(id); await send('/api/v1/desk/crm/leads/'+encodeURIComponent(id),'DELETE'); emitL(); },
      }; },
      onSnapshot(cb){ subsL.push(cb); setTimeout(()=>cb(snapL()),0); return ()=>{}; },
    }; },
    doc(){ return {
      async set(d){ settings=d; await send('/api/v1/desk/crm/settings','PUT',d); emitS(); },
      onSnapshot(cb){ subsS.push(cb); setTimeout(()=>cb(snapS()),0); return ()=>{}; },
    }; },
    async replaceAll(newLeads, newSettings){
      await send('/api/v1/desk/crm/replace','POST',{leads:newLeads||{}, settings:newSettings||null});
      leads.clear();
      Object.entries(newLeads||{}).forEach(([id,d])=>leads.set(id,d));
      if(newSettings){ settings=newSettings; emitS(); }
      emitL();
    },
  };
}
const BULK_CHUNK = 40;
function platformHeaders(auth){
  return {'Content-Type':'application/json', Authorization:'Bearer '+auth.access_token, 'X-Org-Id':auth.org_id};
}
async function pushBulkToPlatform(key, val){
  const auth = platformAuth();
  if(!auth || !auth.org_id) throw new Error('нет сессии CRM');
  const put = async (k, v) => {
    const r = await deskFetch('/api/v1/desk/crm/bulk/'+encodeURIComponent(k), {
      method:'PUT', headers:platformHeaders(auth), body:JSON.stringify(v),
    });
    if(!r.ok){
      if(r.status===413) throw new Error('сервер отклонил слишком большой запрос');
      const t = (await r.text()).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
      throw new Error((t || ('ошибка '+r.status)).slice(0,160));
    }
  };
  if((key==='clients' || key==='catalog') && Array.isArray(val)){
    const parts = Math.max(1, Math.ceil(val.length / BULK_CHUNK));
    for(let i=0;i<parts;i++) await put(key+'-'+i, val.slice(i*BULK_CHUNK, (i+1)*BULK_CHUNK));
    await put(key, {chunked:true, parts, count:val.length});
    return;
  }
  await put(key, val);
}
async function pushClientToPlatform(index, client){
  const auth = platformAuth();
  if(!auth || !auth.org_id) throw new Error('нет сессии CRM');
  const ctrl = new AbortController();
  const timer = setTimeout(()=>ctrl.abort(), 20000);
  try{
    const r = await deskFetch('/api/v1/desk/crm/bulk/clients/item', {
      method:'PUT',
      headers:platformHeaders(auth),
      body:JSON.stringify({
        index,
        client,
        expectInn:String(client&&client.inn||'').replace(/\D/g,''),
        expectName:String(client&&client.name||'').trim(),
      }),
      signal:ctrl.signal,
    });
    if(!r.ok){
      const raw = (await r.text()).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
      let msg = raw;
      try{
        const parsed = JSON.parse(raw);
        if(parsed && typeof parsed.detail==='string') msg = parsed.detail;
      }catch(e){}
      throw new Error((msg || ('ошибка '+r.status)).slice(0,180));
    }
  }catch(e){
    if(e && e.name==='AbortError') throw new Error('сервер не ответил вовремя');
    throw e;
  }finally{
    clearTimeout(timer);
  }
}
async function fetchBulkList(auth, key){
  const load = async (part) => {
    const r = await deskFetch('/api/v1/desk/crm/bulk/'+encodeURIComponent(part), {headers:platformHeaders(auth)});
    if(!r.ok) throw new Error('ошибка '+r.status);
    return r.json();
  };
  const data = await load(key);
  if(Array.isArray(data)) return data;
  if(!data || !data.chunked) return [];
  const parts = Number(data.parts)||0;
  const chunks = await Promise.all(Array.from({length: parts}, (_, i) => load(key+'-'+i).catch(() => [])));
  return chunks.flatMap(chunk => Array.isArray(chunk) ? chunk : []);
}
let serverBulkApplied = false;
async function paintCachedBulk(){
  if(!ownBase()) return;
  let stored = {};
  try{ stored = await IDB.getAll('bulk'); }catch(e){ return; }
  if(serverBulkApplied) return;
  let hit = false;
  for(const key of ['clients','catalog']){
    if(LOCALDATA[key].length) continue;
    if(Array.isArray(stored[key]) && stored[key].length){ LOCALDATA[key] = stored[key]; hit = true; }
  }
  if(stored.meta && typeof stored.meta==='object') LOCALDATA.meta = {...LOCALDATA.meta, ...stored.meta};
  if(hit){ buildClientIndex(); maybeRepairClientLinks(); if(crmRoot() && crmRoot().querySelector('#content')) render(); }
}
async function hydrateBulk(auth){
  if(!ownBase()){ LOCALDATA.clients=[]; LOCALDATA.catalog=[]; S.clientsSync='saved'; return; }
  if(!LOCALDATA.clients.length) S.clientsSync = 'loading';
  let clients = null, catalog = null;
  try{
    [clients, catalog] = await Promise.all([fetchBulkList(auth, 'clients'), fetchBulkList(auth, 'catalog')]);
  }catch(e){
    S.clientsSync = LOCALDATA.clients.length ? 'saved' : 'local';
    if(!LOCALDATA.clients.length) toast('Не удалось загрузить базу из CRM');
    if(crmRoot() && crmRoot().querySelector('#content')) render();
    return;
  }
  serverBulkApplied = true;
  const fresh = {clients, catalog};
  for(const key of ['clients','catalog']){
    const rows = Array.isArray(fresh[key]) ? fresh[key] : [];
    if(rows.length){
      LOCALDATA[key] = rows;
      IDB.put('bulk', key, rows, {localOnly:true}).catch(()=>{});
    } else if(LOCALDATA[key].length && typeof window.__wcbPushBulk==='function'){
      window.__wcbPushBulk(key, LOCALDATA[key]).catch(()=>{});
    } else {
      LOCALDATA[key] = rows;
    }
  }
  S.clientsSync = 'saved';
  buildClientIndex();
  maybeRepairClientLinks();
  if(crmRoot() && crmRoot().querySelector('#content')) render();
}
function syncBanner(){
  if(S.clientsSync==='saving') return '<div class="banner info">Сохраняю базу в CRM, чтобы она открылась на других компьютерах. Эту вкладку лучше не закрывать.</div>';
  if(S.clientsSync==='local') return '';
  return '';
}
async function initPlatform(auth){
  window.__wcbPushBulk = pushBulkToPlatform;
  window.__wcbPushClient = pushClientToPlatform;
  S.platform = true;
  hydrateBulk(auth);
  const r = await deskFetch('/api/v1/desk/crm/snapshot', {headers:{Authorization:'Bearer '+auth.access_token, 'X-Org-Id':auth.org_id}});
  if(!r.ok) throw new Error((await r.text()).slice(0,200));
  const snap = await r.json();
  S.agentsAutoreply = snap.agentsAutoreply === true;
  S.agentsMessengerWrite = snap.agentsMessengerWrite === true;
  if(snap.bulk && snap.bulk.meta && typeof snap.bulk.meta==='object') LOCALDATA.meta = {...LOCALDATA.meta, ...(snap.bulk.meta||{})};
  S.sample = { async json(prompt, opts){
    const res = await deskFetch('/api/v1/desk/crm/ai', {
      method:'POST',
      headers:{'Content-Type':'application/json', Authorization:'Bearer '+auth.access_token, 'X-Org-Id':auth.org_id},
      body:JSON.stringify({prompt, lead_id:(opts&&opts.leadId)||null}),
    });
    if(!res.ok) throw {code:'no_ai', message:(await res.text()).slice(0,200)};
    return res.json();
  }};
  S.platform = true;
  S.aiState = 'on';
  deskFetch('/api/v1/desk/bb/providers', {headers:{Authorization:'Bearer '+auth.access_token, 'X-Org-Id':auth.org_id}})
    .then(r=>r.ok?r.json():[])
    .then(rows=>{ S.bbProviders = Array.isArray(rows)?rows:[]; if(S.openId||S.inboxId) render(); })
    .catch(()=>{ S.bbProviders = []; });
  return makePlatformDb(auth, snap.leads||{}, snap.settings||null);
}

/* ============================ INIT ============================ */
async function init(){
  /* Office shell is the only app menu. CRM view nav stays inside this screen. */
  route();
  let db=null;
  if(LOCAL){
    const auth = await loadPlatformAuth();
    if(window.__deskCrmView) S.view = allowedView(window.__deskCrmView);
    const cachePromise = ownBase() ? paintCachedBulk() : Promise.resolve();
    let platformPromise = null;
    if(auth && auth.org_id) platformPromise = initPlatform(auth);
    await cachePromise;
    if(platformPromise){
      try{ db = await platformPromise; }
      catch(e){ toast('Платформа недоступна, открыта локальная копия'); S.platform=false; S.sample=null; db=await initLocal(); }
    } else { S.aiState='off'; db=await initLocal(); }
    renderSide();
  }
  else {
    claude.use('sample').then(sm=>{ S.sample=sm||null; S.aiState=sm?'on':'off'; renderSide(); }).catch(()=>{S.aiState='off';renderSide();});
    try{ db=await claude.use('db'); }catch(e){ db=null; }
  }
  if(!db){ renderSide(); return; }
  S.db=db; renderSide();
  S.loadTimer=setTimeout(()=>{ if(!S.firstData) toast('Данные CRM пока недоступны — работаю в демо-режиме'); },10000);
  db.collection('leads').onSnapshot(snap=>{
    if(!snap.metadata.fromCache){ S.firstData=true; clearTimeout(S.loadTimer); }
    const remote = snap.docs.map(d=>({id:d.id, ...clone(d.data())}));
    const pend = Object.keys(pending);
    S.leads = remote.map(r=> pend.includes(r.id) ? S.leads.find(x=>x.id===r.id)||r : r);
    for(const id of pend){ if(!S.leads.some(x=>x.id===id) && pending[id]) S.leads.push(clone(pending[id])); }
    if(S.openId && !S.leads.some(l=>l.id===S.openId)) closeDrawer();
    openPendingLead();
    maybeRepairClientLinks();
    scheduleRender({soft:true});
    if(!init._timersRun && !snap.metadata.fromCache){ init._timersRun=true; setTimeout(()=>runTimers(false),500); }
  }, err=>{ clearTimeout(S.loadTimer); toast('Хранилище недоступно: '+(err&&err.code||'')); });
  db.doc('settings/main').onSnapshot(snap=>{
    if(snap.exists){ const d=snap.data()||{}; S.settings={...clone(DEFAULT_SETTINGS), ...clone(d), rules:{...DEFAULT_SETTINGS.rules, ...(d.rules||{})}, stageSla:{...DEFAULT_SETTINGS.stageSla, ...(d.stageSla||{})}, team:Array.isArray(d.team)?d.team:[], teamHidden:Array.isArray(d.teamHidden)?d.teamHidden:(S.settings.teamHidden||[])}; }
    scheduleRender({soft:true});
  }, ()=>{});
}
document.addEventListener('click', function(e){
  const a = e.target && e.target.closest && e.target.closest("#desk-crm-root a[href^='#']");
  if(!a) return;
  const id = (a.getAttribute('href')||'').slice(1);
  if(allowedView(id)!==id) return;
  e.preventDefault();
  if(window.__deskCrmGo) window.__deskCrmGo(id);
  else window.__deskCrmSetView(id);
}, true);
window.__deskCrmMount = function(){
  const el = crmRoot();
  if(!el) return;
  if(!el.querySelector('.app')) el.innerHTML = MARKUP;
  bindStaticChrome();
  if(window.__deskCrmView){
    const next = allowedView(window.__deskCrmView);
    S.view = next;
  }
  if(!window.__deskCrmInited){
    window.__deskCrmInited = true;
    init();
  } else if(el.querySelector('#content')) {
    render();
  }
};
