const TABS_ = ['Заявки по метчингу','Потери','Заблокированные'];
const COLS_ = ['E','G','A'];
const LAST_ = ['K','K','F'];
// Construct nested field selections so parentheses always come in pairs.
function selectFields_(name, ...children){return name+'('+children.join(',')+')';}
const COLOR_ROW_FIELDS_ = selectFields_('sheets',
  selectFields_('properties','sheetId'),
  selectFields_('data','startRow',selectFields_('rowData',
    selectFields_('values','formattedValue',
      selectFields_('effectiveFormat','backgroundColor','backgroundColorStyle')))));


// Endpoint for the separate Tampermonkey widget. Keep deployment Only myself.
function doPost(e){
  const output=obj=>ContentService.createTextOutput(JSON.stringify(
    Object.assign({protocol:'moon-client-history-v1'},obj)))
    .setMimeType(ContentService.MimeType.JSON);
  try{
    const raw=e&&e.postData&&e.postData.contents||'';
    if(raw.length>2048)return output({error:'[REQUEST] Запрос слишком длинный.'});
    const body=JSON.parse(raw);
    if(!body||body.op!=='lookup'||typeof body.book!=='string'||typeof body.id!=='string')
      return output({error:'[REQUEST] Неверный запрос от виджета.'});
    return output(findClient(body.book,body.id));
  }catch(err){
    return output({error:'[REQUEST] Не удалось обработать запрос. Это не означает, что записей нет.'});
  }
}

function doGet(){
  return HtmlService.createHtmlOutput(PAGE_).setTitle('История клиента · пилот')
    .addMetaTag('viewport','width=device-width, initial-scale=1');
}
function range_(tab, cells){return "'" + tab.replace(/'/g,"''") + "'!" + cells;}
function tidy_(s){return String(s == null ? '' : s).trim();}
function colorVote_(cell){
  const fmt=(cell||{}).effectiveFormat||{};
  const c=(fmt.backgroundColorStyle||{}).rgbColor||fmt.backgroundColor;
  if(!c || c.alpha===0) return '';
  const r=c.red||0,g=c.green||0,b=c.blue||0;
  if(r>=0.72 && r-g>=0.32 && r-b>=0.32) return 'red';
  if(g>=0.65 && g-r>=0.30 && g-b>=0.30) return 'green';
  return '';
}
function rowOutcome_(cells){
  // Read A–D and F–G; never use the Client ID cell E.
  const votes=[0,1,2,3,5,6].map(i=>colorVote_(cells[i]));
  const red=votes.filter(v=>v==='red').length;
  const green=votes.filter(v=>v==='green').length;
  return red>=4 && !green ? 'red' : green>=4 && !red ? 'green' : 'unknown';
}
function findClient(url, input){
  const started=Date.now(), key=tidy_(input);
  const id=tidy_(url).match(/^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]+)(?:[/?#]|$)/);
  if(!id) return {error:'Вставьте ссылку на рабочую таблицу Google Sheets.'};
  if(!/^\d{1,30}$/.test(key)) return {error:'Введите точный ID клиента (только цифры).'};
  if(typeof Sheets==='undefined')
    return {error:'[SHEETS_SERVICE] В тестовом проекте Apps Script не подключён сервис Google Sheets API.'};
  try {return findLive_(id[1],key,started);}
  catch(err){
    const msg=String(err && err.message || '');
    if(/row changed/i.test(msg))
      return {error:'[ROW_CHANGED] Таблица изменилась во время поиска. Повторите попытку.'};
    if(/accessnotconfigured|has not been used|service_disabled|is disabled/i.test(msg))
      return {error:'[API_DISABLED] Google Sheets API не включён для тестового проекта.'};
    if(/too many|quota|rate limit|429/i.test(msg))
      return {error:'[RATE_LIMIT] Google временно ограничил запросы. Повторите поиск чуть позже.'};
    if(/permission|forbidden|caller does not|insufficient|not found|403|404/i.test(msg))
      return {error:'Нет доступа к таблице или API Google Sheets. Проверьте аккаунт и ссылку.'};
    const op=msg.match(/sheets\.spreadsheets\.(get|values\.batchGet)/i)?.[1]||'READ';
    return {error:'[LOOKUP_'+op.toUpperCase()+'] Не удалось завершить чтение таблицы. Это не означает, что записей нет.'};
  }
}
function findLive_(book,key,started){
  const meta=Sheets.Spreadsheets.get(book,{fields:'properties(title),sheets(properties(sheetId,title))'});
  const sheets=(meta.sheets||[]).map(s=>s.properties||{});
  const tabs=TABS_.map(n=>sheets.find(s=>s.title===n));
  const missing=TABS_.filter((_,i)=>!tabs[i]);
  if(missing.length) return {error:'Не найдены вкладки: '+missing.join(', ')+'. Проверьте, что открыта нужная таблица.'};
  const request=TABS_.map((tab,i)=>range_(tab,COLS_[i]+':'+COLS_[i]))
    .concat([range_(TABS_[0],'J1:K1'),range_(TABS_[1],'I1:K1'),range_(TABS_[2],'B1:E1')]);
  const results=(Sheets.Spreadsheets.Values.batchGet(book,{ranges:request,valueRenderOption:'FORMATTED_VALUE'}).valueRanges||[]);
  if(results.length!==6) return {error:'Google вернул неполные данные. Поиск не завершён.'};
  const headers=i=>(results[i].values||[])[0]||[];
  if(!/клиент/i.test(tidy_(headers(0)[0])) || !/клиент/i.test(tidy_(headers(1)[0]))
    || !/причин/i.test(tidy_(headers(3)[0])) || !/ком+ентар/i.test(tidy_(headers(3)[1]))
    || !/проект/i.test(tidy_(headers(4)[0])) || !/сумм/i.test(tidy_(headers(4)[1]))
    || !/причин/i.test(tidy_(headers(4)[2])) || !/проект/i.test(tidy_(headers(5)[1])))
    return {error:'Названия столбцов не совпадают с ожидаемыми. Поиск остановлен, чтобы не показать неверный результат.'};
  const rows=results.slice(0,3).map(v=>(v.values||[]).reduce((acc,line,i)=>{
    if(tidy_(line[0])===key)acc.push(i+1);
    return acc;
  },[]).reverse());
  const target=rows.flatMap((list,i)=>list.map(row=>({i,row,range:range_(TABS_[i],(i===0?'A':COLS_[i])+row+':'+LAST_[i]+row)})));
  const byRow=new Map();
  // Batch exact-match rows, not the full notes/history. No cache or writes.
  for(let start=0;start<target.length;start+=60){
    const response=Sheets.Spreadsheets.get(book,{ranges:target.slice(start,start+60).map(t=>t.range),
      fields:COLOR_ROW_FIELDS_});
    for(const sheet of response.sheets||[]) for(const grid of sheet.data||[]){
      const cells=((grid.rowData||[])[0]||{}).values||[];
      byRow.set(sheet.properties.sheetId+':'+((grid.startRow||0)+1),cells);
    }
  }
  const groups=rows.map((list,i)=>list.map(row=>{
    const cells=byRow.get(tabs[i].sheetId+':'+row)||[];
    const v=j=>tidy_((cells[j]||{}).formattedValue);
    if(v(i===0?4:0)!==key) throw new Error('row changed');
    const common={row,link:'https://docs.google.com/spreadsheets/d/'+book+'/edit#gid='+tabs[i].sheetId+'&range='+COLS_[i]+row};
    if(i===0)return Object.assign(common,{project:v(5),amount:v(6),date:v(7),outcome:rowOutcome_(cells),reason:v(9),comment:v(10)});
    if(i===1)return Object.assign(common,{project:v(2),amount:v(3),reason:v(4)});
    return Object.assign(common,{project:v(2),date:v(4),note:v(5)});
  }));
  return {groups,key,title:(meta.properties||{}).title||'',ms:Date.now()-started};
}

const PAGE_=String.raw`<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><base target="_blank"><style>
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#edf4fc;background:#0d1422}
main{max-width:920px;margin:auto;padding:clamp(18px,5vw,48px)}
.kicker{font-size:13px;text-transform:uppercase;letter-spacing:.14em;color:#9fbbff;font-weight:750}
h1{font-size:clamp(30px,6vw,46px);line-height:1.1;margin:8px 0} p{margin:5px 0;color:#b7c6d9}
form,.panel,article{border:1px solid #344867;border-radius:16px;background:#152137;padding:16px}
form{margin:22px 0} label{display:block;font-size:15px;font-weight:650;margin:4px 0}
input,button{font:inherit;border-radius:10px;padding:11px}
input{width:100%;border:1px solid #516582;background:#0c1729;color:#fff}
button{background:#a7c7ff;color:#09162a;border:0;font-weight:750;cursor:pointer}
button:disabled{opacity:.6;cursor:wait} :focus-visible{outline:3px solid #92c2ff;outline-offset:2px}
.line{display:grid;grid-template-columns:1fr auto;gap:9px}.field{margin-bottom:13px}
.panel{margin:12px 0}h2{font-size:19px;margin:0 0 9px}article{background:#0e1a2c;margin-top:8px}
.badge{display:inline-block;border-radius:999px;padding:3px 10px;font-weight:700;font-size:14px;background:#263653;color:#f2f5fb}
.red{background:#522833;color:#ffd2d7}.green{background:#153f36;color:#aff3da}
a{color:#bad1ff} .small{font-size:14px;color:#becce1}.error{color:#ffb7bd}
.summary{margin:14px 0;overflow-wrap:anywhere} .facts{margin:6px 0;color:#dee8f7} .comment{white-space:pre-wrap;overflow-wrap:anywhere}
</style></head><body><main>
<div class="kicker">Moon Matching · Только чтение · Тест 1.0.2</div><h1>История клиента</h1>
<p>Поиск по трём вкладкам рабочей таблицы. Данные не меняются.</p>
<form id="form"><div class="field"><label for="book">Ссылка на рабочую таблицу</label>
<input id="book" type="url" required placeholder="https://docs.google.com/spreadsheets/d/…" autocomplete="off"></div>
<label for="client">ID клиента</label><div class="line"><input id="client" required inputmode="numeric" autocomplete="off" placeholder="Вставьте точный ID"><button id="go" type="submit">Найти</button></div></form>
<div class="summary" id="summary" role="status" aria-live="polite"></div><div id="out"></div>
<noscript>Для поиска нужен JavaScript.</noscript>
<script>
const by=id=>document.getElementById(id), form=by('form'), go=by('go'), summary=by('summary'), out=by('out');
const labels=['Заявки по метчингу','Потери','Заблокированные'];
const t=(tag,value,cls,parent)=>{const e=document.createElement(tag);e.textContent=value;if(cls)e.className=cls;parent.append(e);return e;};
const elapsed=n=>new Intl.NumberFormat('ru',{maximumFractionDigits:1}).format(n/1000);
function draw(res, started){
  go.disabled=false;go.textContent='Найти';
  if(!res||res.error){summary.className='summary error';summary.textContent=res?.error||'Поиск не завершился. Повторите попытку.';return;}
  summary.className='summary';
  summary.textContent='ID '+res.key+' · '+res.title+' · '+elapsed(performance.now()-started)+' с';
  res.groups.forEach((rows,i)=>{
    const box=t('section','','panel',out);t('h2',labels[i]+' · '+rows.length,'',box);
    if(!rows.length)t('p','Не найдено по этому ID','',box);
    rows.forEach(r=>{
      const card=t('article','','',box);
      const badge=i===0?({red:'Не одобрено',green:'Одобрено',unknown:'Статус по цвету неясен'})[r.outcome]:i===1?'Есть запись в потерях':'Есть запись в списке';
      t('span',badge,'badge '+(i===0?r.outcome:''),card);
      t('p',[r.project,r.amount,r.date].filter(Boolean).join(' · ')||'Нет дополнительных данных','facts',card);
      if(i<2)t('p','Причина: '+(r.reason||'не указана'),'comment',card);
      if(i===0)t('p','Комментарий: '+(r.comment||'не указан'),'comment',card);
      if(i===2&&r.note)t('p',r.note,'comment',card);
      const link=t('a','Открыть строку '+r.row,'small',card);link.href=r.link;link.target='_blank';link.rel='noopener noreferrer';
    });
  });
}
form.addEventListener('submit',e=>{
  e.preventDefault();out.replaceChildren();summary.className='summary';summary.textContent='Проверяем три вкладки…';
  go.disabled=true;go.textContent='Поиск…';const started=performance.now();
  google.script.run.withSuccessHandler(res=>draw(res,started))
    .withFailureHandler(()=>draw({error:'Подключение не удалось. Проверьте доступ к приложению Google.'},started))
    .findClient(by('book').value.trim(),by('client').value.trim());
});
</script></main></body></html>`;
