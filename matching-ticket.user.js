// ==UserScript==
// @name         Moon - Matching Helper
// @namespace    local.movepay.matching
// @version      2.1.9
// @homepageURL  https://github.com/akintomoon/Matching-Doc-Helper
// @updateURL    https://raw.githubusercontent.com/akintomoon/Matching-Doc-Helper/main/matching-ticket.user.js
// @downloadURL  https://raw.githubusercontent.com/akintomoon/Matching-Doc-Helper/main/matching-ticket.user.js
// @description  Matching Doc Helper: reservations to Google Sheets, withdrawal filters and Jira cancellation drafts.
// @match        https://pub.prod.movepay.online/frontoffice/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        GM_setClipboard
// @grant        GM_openInTab
// @match        https://tasks.deltasystem.tech/servicedesk/customer/portal/22/create/894*
// @match        https://tasks.deltasystem.tech/servicedesk/customer/portal/22/create/1170*
// @match        https://cc.boadmin.org/*
// @match        https://gm.boadmin.org/*
// @match        https://dy.boadmin.org/*
// @match        https://mr.boadmin.org/*
// @match        https://rs.boadmin.org/*
// @match        https://kn.boadmin.org/*
// @match        https://backoffice.kent.casino/*
// @match        https://kt.boadmin.org/*
// @match        https://ak.boadmin.org/*
// @grant        GM_deleteValue
// @grant        unsafeWindow
// @connect      script.google.com
// @connect      script.googleusercontent.com
// @run-at       document-idle
// @noframes
// ==/UserScript==

(() => {
  'use strict';
  if (location.hostname !== 'pub.prod.movepay.online') return;
  const ROUTE = '/frontoffice/matching/reviews';
  const HOST_ID = 'matching-ticket-saver';
  let busy = false;
  let current = null;
  let ui;
  let activePanel = null;
  let comparison = null;
  const openingAttempts = new WeakMap();
  const payeeAttempts = new WeakMap();

  function normalizeTicket(value) {
    const url = new URL(value.trim());
    if (url.origin !== 'https://app.helpdesk.com' || url.username || url.password ||
        !/^\/tickets\/[A-Za-z0-9_-]{1,100}\/?$/.test(url.pathname)) {
      throw new Error('Paste a HelpDesk ticket link.');
    }
    return url.origin + url.pathname.replace(/\/$/, '');
  }

  function visible(element) {
    return element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
  }

  function normalizeProject(value) {
    const name = String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
    return /^(?:cat|cc|cat casino)(?:\s*\(cc\))?$/.test(name) ? 'cat' : name;
  }

  function normalizeDepositAmount(raw) {
    let value = raw.replace(/\s|RUB|₽/gi, '');
    if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(value)) value = value.replace(/,/g, '');
    else if (/^\d+,\d{1,2}$/.test(value)) value = value.replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(value) || !Number.isFinite(Number(value))) throw new Error('Cannot read Amount to pay.');
    return value.replace(/^0+(?=\d)/, '').replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
  }

  function parseReservationText(text) {
    const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const section = lines.indexOf('Deposit and withdrawal');
    if (section < 0) throw new Error('Open “Deposit and withdrawal” to read the details.');
    const end = lines.indexOf('Payee', section + 1);
    const details = lines.slice(section + 1, end < 0 ? undefined : end);
    function field(source, label, pattern) {
      const values = [];
      for (let i = 0; i < source.length; i++) {
        if (source[i] === label) values.push(source[i + 1] || '');
        else if (source[i].startsWith(label + '\t') || source[i].startsWith(label + ' ')) {
          const value = source[i].slice(label.length).trim();
          // Ignore unrelated labels such as “Deposit via”.
          if (pattern.test(value)) values.push(value);
        }
      }
      if (values.length !== 1 || !pattern.test(values[0])) throw new Error('Cannot read ' + label + '. Open “Deposit and withdrawal” and check the details.');
      return values[0];
    }
    return {
      deposit: field(lines.slice(0, section), 'Deposit', /^\d{1,30}$/),
      amount: normalizeDepositAmount(field(lines.slice(0, section), 'Amount to pay', /^[0-9][0-9\s.,]*(?:\s*RUB|\s*₽)?$/i)),
      withdrawal: field(details, 'Withdrawal', /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/),
      client: field(details, 'User ID', /^\d{1,30}$/),
      project: field(details, 'Brand', /^(?![=+@-])[^\r\n\t]{1,100}$/)
    };
  }

  function expandDetails(panel, reservation) {
    const label = 'Deposit and withdrawal';
    const candidates = [...panel.querySelectorAll('button,[role="button"],summary,[aria-expanded]')]
      .filter(e => visible(e) && e.textContent.trim() === label);
    // A non-button accordion header may wrap its label in several elements.
    if (!candidates.length) {
      const matches = [...panel.querySelectorAll('*')].filter(e => visible(e) && e.textContent.trim() === label);
      const outer = matches.filter(e => !matches.includes(e.parentElement));
      candidates.push(...outer);
    }
    const unique = candidates.filter(e => !candidates.some(other => other !== e && other.contains(e)));
    if (unique.length !== 1) return;
    const control = unique[0];
    const details = control.closest('details');
    const state = control.getAttribute('aria-expanded');
    if (state === 'true' || (details && details.open)) return;
    if (state !== 'false' && !details) {
      // With no explicit state, don't toggle a section already showing its data.
      try { parseReservationText(panel.innerText); return; } catch (_) {}
      const sectionText = panel.innerText.split(label)[1] || '';
      if (/User ID\s+\d+/.test(sectionText) && /Brand\s+\S+/.test(sectionText)) return;
    }
    if (openingAttempts.get(control) === reservation) return;
    openingAttempts.set(control, reservation);
    control.click();
    // Re-read after both immediate rendering and accordion animation.
    [100, 400, 1000, 2000].forEach(delay => setTimeout(refresh, delay));
  }

  function expandPayee(panel, reservation) {
    const matches = [...panel.querySelectorAll('*')]
      .filter(e => visible(e) && e.textContent.trim() === 'Payee');
    const headers = matches.filter(e => !matches.some(other => other !== e && e.contains(other)));
    if (headers.length !== 1) return;
    const header = headers[0];
    const semantic = header.closest('button,[role="button"],summary,[aria-expanded]');
    const control = semantic && semantic.textContent.trim() === 'Payee' ? semantic : header;
    // Find the smallest Payee container, without crossing into other sections.
    let section = control.parentElement;
    while (section && section !== panel && !/Requisite type|SHOW IN FULL/i.test(section.innerText || '')) {
      section = section.parentElement;
    }
    const scoped = section && section !== panel && !/Deposit and withdrawal/.test(section.innerText || '');
    const state = control.getAttribute('aria-expanded');
    const details = control.closest('details');
    const isOpen = state === 'true' || (details && details.open) || (scoped && /Requisite type|SHOW IN FULL/i.test(section.innerText));
    const attempt = payeeAttempts.get(control);
    if (!isOpen && (!attempt || attempt.reservation !== reservation || (attempt.count < 3 && Date.now() - attempt.time > 700))) {
      payeeAttempts.set(control, {reservation, count:attempt?.reservation === reservation ? attempt.count + 1 : 1, time:Date.now()});
      control.click();
      [100, 400, 1000, 2000].forEach(delay => setTimeout(refresh, delay));
      return;
    }
    if (!scoped) return;
    const buttons = [...section.querySelectorAll('*')]
      .filter(e => visible(e) && /^SHOW IN FULL$/i.test(e.textContent.trim()));
    const unique = buttons.filter(e => !buttons.some(other => other !== e && e.contains(other)));
    if (unique.length !== 1) return;
    const button = unique[0];
    if (openingAttempts.get(button) === reservation) return;
    openingAttempts.set(button, reservation);
    button.click();
  }

  function readReservation() {
    activePanel = null;
    const headings = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')]
      .filter(e => visible(e) && /^Reservation\s*#\s*\d+$/i.test(e.textContent.trim()));
    if (headings.length !== 1) throw new Error('Open one reservation to continue.');
    const heading = headings[0];
    const reservation = heading.textContent.match(/#\s*(\d+)/)[1];
    for (let panel = heading.parentElement; panel && panel !== document.body; panel = panel.parentElement) {
      const text = panel.innerText;
      if (!text.split(/\r?\n/).some(line => line.trim() === 'Deposit and withdrawal')) continue;
      // Stop at the first enclosing panel even if details are missing.
      activePanel = panel;
      expandDetails(panel, reservation);
      expandPayee(panel, reservation);
      return {reservation, ...parseReservationText(panel.innerText)};
    }
    throw new Error('Open “Deposit and withdrawal” in the reservation.');
  }

  function backofficeURL(record) {
    const hosts = {cat:'cc', daddy:'dy', r7:'rs', gama:'gm', kent:'kn', kometa:'kt', arkada:'ak'};
    const project = normalizeProject(record.project);
    if (!Object.prototype.hasOwnProperty.call(hosts, project)) throw new Error('No backoffice configured for this project.');
    if (typeof record.client !== 'string' || !/^\d{1,30}$/.test(record.client)) throw new Error('Cannot read the client ID.');
    return 'https://' + hosts[project] + '.boadmin.org/ru/Users/Summary/' + record.client;
  }

  function receiptURL(panel) {
    const links = [...panel.querySelectorAll('a[href]')].filter(e => visible(e) && e.textContent.trim() === 'Open the receipt file');
    if (links.length !== 1) throw new Error('Cannot find one receipt link in this reservation.');
    const url = new URL(links[0].href, location.href);
    if (!['https:', 'blob:'].includes(url.protocol)) throw new Error('Unsupported receipt link. Open the receipt manually.');
    return url.href;
  }

  function parsePayee(text) {
    const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const start = lines.indexOf('Payee');
    const labels = ['Requisite type', 'Recipient name', 'Phone number', 'Bank'];
    const result = {};
    for (const label of labels) {
      const found = lines.slice(start + 1).filter(line => line === label);
      const index = start < 0 || found.length !== 1 ? -1 : lines.indexOf(label, start + 1);
      const value = index < 0 ? '' : lines[index + 1] || '';
      result[label] = labels.includes(value) || /^(SHOW IN FULL|HIDE)$/i.test(value) ? '' : value;
    }
    return result;
  }

  function phoneDigits(value) {
    // Only formatting is ignored. Masked, partial and mixed text never confirm a match.
    const text = String(value || '').trim();
    if (!/^\+?[\d\s().-]+$/.test(text)) return null;
    const digits = text.replace(/\D/g, '');
    return /^\d{10,15}$/.test(digits) ? digits : null;
  }

  function comparePhones(payee, receipt) {
    const left = phoneDigits(payee), right = phoneDigits(receipt);
    return {left, right, state: !left || !right ? 'unknown' : left === right ? 'match' : 'different'};
  }

  function closeComparison() {
    if (!comparison) return;
    const previous = comparison; comparison = null;
    previous.cleanup?.(); previous.dialog.close(); previous.host.remove();
  }


  function reviewPage100(value) {
    const url=new URL(value); url.searchParams.set('size','100'); url.searchParams.set('page','1'); return url.href;
  }
  function depositProcessed(text) {
    const matches=[...text.matchAll(/Processed on\s+(\d{1,2} [A-Za-z]{3} \d{4}) at (\d{2}:\d{2}:\d{2}) UTC/g)];
    return matches.length===1 ? matches[0][2]+' '+matches[0][1]+' UTC' : null;
  }
  function depositMerchantToken(text) {
    const lines=String(text||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    const values=[];
    for(let i=0;i<lines.length;i++) {
      if(/^(Merchant TX ID|Merchant Transaction ID)$/i.test(lines[i])) values.push(lines[i+1]||'');
    }
    return values.length===1 && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(values[0]) && !/^(N\/A|None)$/i.test(values[0]) ? values[0] : null;
  }
  function loadDepositTime(record, output, tokenOutput) {
    const frame=document.createElement('iframe');
    frame.style.cssText='position:fixed;left:-10000px;width:1200px;height:800px;visibility:hidden';
    frame.title='Loading deposit timestamp';
    frame.src='/frontoffice/transactions/'+record.deposit;
    let timer, attempts=0, expanded=false;
    const cleanup=()=>{clearInterval(timer);frame.remove();};
    timer=setInterval(()=>{
      if(!output.isConnected){cleanup();return;}
      try {
        const doc=frame.contentDocument;
        const text=doc?.body?.innerText || '';
        const url=new URL(frame.contentWindow.location.href);
        if(url.pathname==='/frontoffice/transactions/'+record.deposit && text.includes(record.deposit)) {
          const value=depositProcessed(text);
          if(value) output.textContent=value;
          const token=depositMerchantToken(text);
          if(token && tokenOutput) tokenOutput.textContent=token;
          if(value && (!tokenOutput || token)){cleanup();return;}
          if(tokenOutput && !token && !expanded) {
            const controls=[...doc.querySelectorAll('button,[role="button"],summary')].filter(e=>e.getClientRects().length && /^Additional fields$/i.test(e.textContent.trim()));
            const control=controls.find(e=>!controls.some(other=>other!==e && e.contains(other)));
            if(control && control.getAttribute('aria-expanded')!=='true'){control.click();expanded=true;}
          }
        }
      } catch (_) {}
      if(++attempts>=40){if(output.textContent==='Загрузка…')output.textContent='Не удалось загрузить — откройте депозит для проверки';if(tokenOutput && tokenOutput.textContent==='Загрузка…')tokenOutput.textContent='Не удалось прочитать — проверьте депозит';cleanup();}
    },500);
    document.body.append(frame);
    return cleanup;
  }

  function showComparison(record, receipt) {
    closeComparison();
    const host = document.createElement('div');
    const root = host.attachShadow({mode:'closed'});
    root.innerHTML = `<style>
      *{box-sizing:border-box}dialog{width:1200px;max-width:96vw;height:86vh;max-height:94vh;border:1px solid #526381;border-radius:12px;padding:12px;background:#202638;color:#eaf0ff;font:14px system-ui}dialog::backdrop{background:#0009}header{display:flex;justify-content:space-between;gap:12px;align-items:center;margin-bottom:12px}h2{font-size:18px;margin:0}.layout{display:grid;grid-template-columns:270px minmax(0,1fr);gap:8px;height:calc(100% - 48px)}.info{overflow:auto;padding-right:4px}.data-section+.data-section{border-top:1px solid #526381;margin-top:10px;padding-top:8px}.section-title{margin:0 0 6px;color:#b8c9e6;font-size:12px;font-weight:600}.data-section>label:first-of-type{margin-top:4px}label{display:block;color:#c7d7f1;margin:8px 0 3px}.value{font-size:21px;font-weight:650;overflow-wrap:anywhere}input{width:100%;padding:12px;border:1px solid #71829d;border-radius:7px;font:19px monospace;color:white;background:#131a29}button,a{font:600 13px system-ui}button{cursor:pointer;border:0;border-radius:6px;padding:9px 12px;background:#8bb9ff;color:#111827}a{color:#a8ceff}.result{padding:12px;margin-top:12px;border:1px solid #71829d;border-radius:7px}.result[data-state=match]{color:#80eba4}.result[data-state=different]{color:#ff9ba7}.digits{font:19px monospace;overflow-wrap:anywhere}.digits p{margin:6px 0}.reload{margin-top:8px}.digits mark{background:#8a293c;color:white}p{line-height:1.4}.note{font-size:12px;color:#bdcbe1}.layout.wide{grid-template-columns:1fr}.layout.wide .info{display:none}.receipt{min-width:0;display:flex;flex-direction:column;min-height:0;gap:8px}iframe{flex:1;width:100%;min-height:300px;background:white;border:0;border-radius:6px}@media(max-width:750px){.layout{display:flex;flex-direction:column;height:auto}.info{overflow:visible}iframe{height:55vh;flex:auto}}
    </style><dialog aria-label="Сверка реквизитов"><header><h2></h2><button class="close" type="button">Закрыть · Esc</button></header><div class="layout"><div class="info"><section class="data-section" aria-label="Payee"><h3 class="section-title">PAYEE</h3><div class="fields"></div><button class="reload" type="button">Обновить данные Payee</button></section><section class="data-section" aria-label="Депозит"><h3 class="section-title">ДЕПОЗИТ</h3><label>ФУН · Merchant TX ID депозита</label><div class="deposit-token value">Загрузка…</div><label>Processed (UTC) · депозит</label><div class="deposit-time value">Загрузка…</div></section><section class="data-section" aria-label="Сравнение телефона"><h3 class="section-title">СРАВНЕНИЕ ТЕЛЕФОНА</h3><label for="receipt-phone">Телефон получателя из чека</label><input id="receipt-phone" autocomplete="off" placeholder="Вставьте номер из чека"><div class="result" role="status" aria-live="polite"></div><div class="digits"></div><p class="note">Сравниваются только полные номера. Пробелы, +, скобки и дефисы не учитываются. Имя и банк проверьте по чеку вручную.</p></section></div><div class="receipt"><a target="_blank" rel="noopener noreferrer">Открыть чек отдельно ↗</a><span class="note">Если предпросмотр пуст или сайт запрещает его показ, откройте чек отдельно.</span><iframe title="Предпросмотр чека" referrerpolicy="no-referrer"></iframe></div></div></dialog>`;
    const dialog = root.querySelector('dialog');
    root.querySelector('h2').textContent = 'Сверка · Reservation #' + record.reservation;
    const input = root.querySelector('input');
    let payee = parsePayee(activePanel.innerText);
    function updateResult() {
      const result = comparePhones(payee['Phone number'], input.value);
      const box = root.querySelector('.result'); box.dataset.state = result.state;
      box.textContent = result.state === 'match' ? 'Совпадает: полный номер' : result.state === 'different' ? 'Не совпадает' : 'Недостаточно данных — нужен полный номер Payee и номер из чека';
      const digits = root.querySelector('.digits'); digits.replaceChildren();
      if (result.state === 'unknown') return;
      for (const [label, value, other] of [['Payee: ',result.left,result.right],['Чек: ',result.right,result.left]]) {
        const line = document.createElement('p'); line.append(document.createTextNode(label));
        [...value].forEach((char,i) => { const span = document.createElement(char === other[i] ? 'span' : 'mark'); span.textContent = char; line.append(span); });
        digits.append(line);
      }
    }
    function renderFields() {
      const fields = root.querySelector('.fields'); fields.replaceChildren();
      for (const label of ['Amount to pay','Phone number','Recipient name','Bank']) {
        const caption = document.createElement('label'); caption.textContent = label;
        const value = document.createElement('div'); value.className = 'value'; value.textContent = label === 'Amount to pay' ? record.amount + ' RUB' : payee[label] || 'Не удалось прочитать';
        fields.append(caption,value);
      }
      updateResult();
    }
    root.querySelector('.reload').onclick = () => {
      try {
        const fresh = readReservation();
        if (JSON.stringify(fresh) !== JSON.stringify(record)) { closeComparison(); return; }
        payee = parsePayee(activePanel.innerText); renderFields();
      } catch (_) { closeComparison(); }
    };
    root.querySelector('.close').onclick = closeComparison;
    dialog.addEventListener('cancel', e => { e.preventDefault(); closeComparison(); });
    input.addEventListener('input', updateResult);
    root.querySelector('a').href = receipt;
    root.querySelector('iframe').src = receipt;

    renderFields(); document.body.append(host);
    comparison = {host,dialog,record:JSON.stringify(record), update() {
      const next = parsePayee(activePanel.innerText);
      if (JSON.stringify(next) !== JSON.stringify(payee)) { payee = next; renderFields(); }
    }}; dialog.showModal();
    const stopLoading=loadDepositTime(record,root.querySelector('.deposit-time'),root.querySelector('.deposit-token'));
    const escape=e=>{if(e.key==='Escape'){e.preventDefault();closeComparison();}};
    document.addEventListener('keydown',escape,true);
    comparison.cleanup=()=>{stopLoading();document.removeEventListener('keydown',escape,true);};
  }

  function openComparisonOnly() {
    try {
      const record = readReservation();
      if (!current || JSON.stringify(record) !== JSON.stringify(current)) throw new Error('Reservation changed. Try again.');
      showComparison(record, receiptURL(activePanel));
    } catch (error) { ui.status.textContent = error.message; }
  }

  function openBackoffice(withReceipt = false) {
    if (busy) return;
    try {
      if (location.pathname.replace(/\/$/, '') !== ROUTE) throw new Error('Open Payment reviews first.');
      const detected = readReservation();
      if (!current || JSON.stringify(current) !== JSON.stringify(detected)) {
        refresh();
        throw new Error('Reservation changed. Check the preview, then try again.');
      }
      const url = backofficeURL(detected);
      const receipt = withReceipt ? receiptURL(activePanel) : null;
      GM_setClipboard(detected.client, 'text');
      // Insert each tab beside MovePay: Fundist first, then receipt to its left.
      GM_openInTab(url, {active:!withReceipt, insert:true, setParent:true});
      if (receipt) GM_openInTab(receipt, {active:false, insert:true, setParent:true});
      ui.status.textContent = 'Client ID copied · opened ' + detected.project + (receipt ? ' · чек и Фундист открыты в фоне' : '');
    } catch (error) { ui.status.textContent = error.message; }
  }

  function settings() {
    const previous = GM_getValue('connection', {});
    const endpoint = prompt('Paste the Google Apps Script web app URL (ending /exec):', previous.endpoint || '');
    if (endpoint === null) return;
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(endpoint.trim())) {
      alert('Use the deployed Google Apps Script URL ending /exec.'); return;
    }
    const secret = prompt('Paste your connection key from Google Apps Script setup:', previous.secret || '');
    if (secret === null) return;
    if (!/^[a-f0-9]{64}$/i.test(secret.trim())) { alert('The connection key should contain 64 letters and numbers.'); return; }
    GM_setValue('connection', {endpoint: endpoint.trim(), secret: secret.trim()});
    if (ui) ui.status.textContent = 'Connected settings saved. Ready for a test.';
  }

  function send(record) {
    const config = GM_getValue('connection', {});
    if (!config.endpoint || !config.secret) throw new Error('Click Settings to connect TEST first.');
    return new Promise((resolve, reject) => GM_xmlhttpRequest({
      method: 'POST', url: config.endpoint, anonymous: true,
      headers: {'Content-Type': 'application/json'},
      data: JSON.stringify({secret: config.secret, record}), timeout: 45000,
      onload: response => {
        try {
          if (response.status !== 200) throw new Error('Google returned an error. Check the connection settings.');
          const result = JSON.parse(response.responseText);
          if (!result.ok) throw new Error(result.error || 'Google could not save this row.');
          if (result.schemaVersion !== 2) throw new Error('Update the Google receiver deployment first. The old receiver may have saved A–F without Сумма; check the row before retrying.');
          if (!Number.isInteger(result.row) || result.row < 2) throw new Error('Google did not confirm a row.');
          resolve(result);
        } catch (error) { reject(new Error(error instanceof SyntaxError ? 'Google did not return a save confirmation. Check web app access.' : error.message)); }
      },
      onerror: () => reject(new Error('Connection failed. Your ticket is kept; retry is safe.')),
      ontimeout: () => reject(new Error('Save was not confirmed. Retry is safe: duplicates are checked.'))
    }));
  }

  async function save() {
    if (busy) return;
    try {
      if (location.pathname.replace(/\/$/, '') !== ROUTE) throw new Error('Open Payment reviews first.');
      const detected = readReservation();
      if (!current || JSON.stringify(current) !== JSON.stringify(detected)) {
        current = detected; refresh(); throw new Error('Reservation changed. Check the preview, then press GO.');
      }
      const record = {...detected, ticket: normalizeTicket(ui.ticket.value)};
      const draft = ui.ticket.value;
      busy = true; ui.go.disabled = true; ui.ticket.disabled = true;
      ui.status.textContent = 'Saving reservation #' + record.reservation + '…';
      const result = await send(record);
      ui.status.textContent = (result.duplicate ? 'Already saved' : 'Saved') + ' — row ' + result.row + ', reservation #' + record.reservation;
      if (ui.ticket.value === draft) { ui.ticket.value = ''; GM_setValue('draft', ''); }
    } catch (error) { ui.status.textContent = error.message; }
    finally { busy = false; ui.ticket.disabled = false; refresh(); }
  }


  function makeDraggable(host, handle) {
    handle.style.cursor = 'move'; handle.style.touchAction = 'none';
    let start;
    handle.addEventListener('pointerdown', e => {
      if(e.button !== 0 || e.target.closest('button,input,a')) return;
      const r=host.getBoundingClientRect(); start={x:e.clientX,y:e.clientY,left:r.left,top:r.top};
      handle.setPointerCapture(e.pointerId); e.preventDefault();
    });
    handle.addEventListener('pointermove', e => {
      if(!start) return;
      host.style.transform='none';
      host.style.left=Math.max(0,Math.min(innerWidth-host.offsetWidth,start.left+e.clientX-start.x))+'px';
      host.style.top=Math.max(0,Math.min(innerHeight-handle.offsetHeight,start.top+e.clientY-start.y))+'px';
    });
    handle.addEventListener('pointerup',()=>{start=null;});
    handle.addEventListener('pointercancel',()=>{start=null;});
  }

  // Private, read-only client history. Uses the same Google pilot as the standalone widget.
  function mountClientHistory(host,parentRoot,slot,button) {
    const names=['Заявки по метчингу','Потери','Заблокированные'];
    const outcomes={red:'Не одобрено',green:'Одобрено',unknown:'Статус по цвету неясен'};
    const authError='[GOOGLE_ACCESS] Откройте тестовое приложение в Google и проверьте, что вы вошли в нужный аккаунт. Не открывайте доступ «Всем».';
    const protocol='moon-client-history-v1', started=()=>performance.now();
    const clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
    const url=(raw,kind)=>{
      try{
        const x=new URL(String(raw||'').trim());
        if(x.protocol!=='https:'||x.username||x.password||x.port)return '';
        if(kind==='endpoint'&&x.hostname==='script.google.com'&&/^\/(?:macros\/(?:u\/\d+\/)?|a\/macros\/[A-Za-z0-9.-]+\/)s\/[A-Za-z0-9_-]+\/exec\/?$/.test(x.pathname))
          return x.origin+x.pathname.replace(/\/$/,'');
        if(kind==='book'&&x.hostname==='docs.google.com'){
          const m=x.pathname.match(/^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]+)(?:\/|$)/);
          return m?'https://docs.google.com/spreadsheets/d/'+m[1]+'/edit':'';
        }
        return '';
      }catch{return '';}
    };

    const root=slot.attachShadow({mode:'closed'});
    const staticUI=`
  <style>
  *{box-sizing:border-box} [hidden]{display:none!important}
  button,input,a{font:inherit}button{cursor:pointer}button:disabled{cursor:wait;opacity:.6}
  button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid #b7d1ff;outline-offset:2px}
  .panel{color:#edf3ff;background:#172135;font:12px/1.45 system-ui,sans-serif;border:1px solid #435a80;border-radius:9px;padding:10px;overflow:auto;overscroll-behavior:contain}
  header,.row{display:flex;align-items:center;gap:8px}header{justify-content:space-between;flex-wrap:wrap;margin-bottom:10px}h2{font-size:14px;margin:0}
  header small{display:block;color:#9db7ea;font-size:12px}.icon,.secondary{background:#243551;color:#e0ebff;border:1px solid #4b6083;border-radius:9px;padding:6px 9px}
  .close{font-size:18px;padding:1px 8px}.tools{display:flex;gap:6px}
  label{display:block;font-weight:650;margin:6px 0 3px}input{width:100%;min-width:0;background:#0b1321;color:#f1f5ff;border:1px solid #4f6488;border-radius:9px;padding:9px}
  .row input{flex:1}.main{background:#a3c4ff;color:#0a1830;border:0;font-weight:750;padding:9px 13px;border-radius:9px;white-space:nowrap}
  .config{padding:8px 0 12px;border-bottom:1px solid #354a6c;margin-bottom:8px}.config .row{margin-top:8px;flex-wrap:wrap}
  .status{margin:8px 0 0;color:#bdcbe1;overflow-wrap:anywhere}.error{color:#ffc0c6}
  section{border-top:1px solid #344969;margin-top:10px;padding-top:9px}h3{margin:0;font-size:14px}article{margin:6px 0 0;padding:8px;background:#1c2a43;border-radius:9px}
  article p{margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere}.tag{display:inline-block;padding:1px 7px;border-radius:999px;font-weight:700;background:#354663;color:#e8efff}.red{background:#643343;color:#ffe0e1}.green{background:#215143;color:#c3ffea}
  a{color:#bdd5ff}.none{color:#b7c7e1;margin:3px 0}
  </style>
  <div class="panel" id="panel" role="region" aria-label="История клиента" hidden>
  <header><div><h2>История клиента</h2><small>Только чтение · Пилот</small></div><div class="tools"><button type="button" class="icon settings" aria-expanded="false" aria-controls="config">Настройки</button><button type="button" class="icon close" aria-label="Закрыть">×</button></div></header>
  <form class="config" id="config" hidden>
  <label for="endpoint">Ссылка на приватное приложение Google (/exec)</label><input id="endpoint" type="url" autocomplete="off" required placeholder="https://script.google.com/macros/s/…/exec">
  <label for="book">Ссылка на рабочую таблицу</label><input id="book" type="url" autocomplete="off" required placeholder="https://docs.google.com/spreadsheets/d/…">
  <div class="row"><button type="submit" class="secondary">Сохранить</button><button type="button" class="secondary open-google" hidden>Открыть приложение Google</button></div>
  </form>
  <form class="query"><label for="client">ID клиента</label><div class="row"><input id="client" inputmode="numeric" autocomplete="off" required maxlength="30" placeholder="Вставьте точный ID"><button type="submit" class="main">Найти</button></div></form>
  <p class="status" role="status" aria-live="polite"></p><div class="results"></div></div>`;
    root.innerHTML=staticUI;
    const $=s=>root.querySelector(s);
    const panel=$('.panel'),config=$('.config'),search=$('.query'),submit=$('.main'),client=$('#client'),status=$('.status'),out=$('.results');
    let endpoint=url(GM_getValue('clientHistoryEndpoint',''),'endpoint'),book=url(GM_getValue('clientHistoryBook',''),'book');
    let active=null, revision=0;
    function fitPanel(reveal=false) {
      if (panel.hidden || !host.isConnected) return;
      let y=host.getBoundingClientRect().top;
      if (reveal && y > Math.max(8,innerHeight-420)) {
        host.style.top=Math.max(8,innerHeight-420)+'px';
        y=host.getBoundingClientRect().top;
      }
      const above=panel.getBoundingClientRect().top-y;
      panel.style.maxHeight=Math.max(80,Math.min(415,innerHeight-y-above-14))+'px';
    }
    function setStatus(text,error=false){status.textContent=text; status.classList.toggle('error',error);}
    function settings(show){
      config.hidden=!show; $('.settings').setAttribute('aria-expanded',String(show));
      if(show){$('#endpoint').value=endpoint;$('#book').value=book;$('.open-google').hidden=!endpoint;}
    }
    function cancel(){
      revision++;
      if(active){try{active.abort();}catch{}active=null;}
      submit.disabled=false;submit.textContent='Найти';
    }
    function toggle(show, returnFocus=false){
      if (panel.hidden===!show) return;
      panel.hidden=!show;
      slot.hidden=!show;
      button.setAttribute('aria-expanded',String(show));
      if(show){
        settings(!endpoint||!book);
        fitPanel(true);
        (config.hidden?client:$('#endpoint')).focus();
      } else {
        cancel();out.replaceChildren();client.value='';setStatus('');
        if (returnFocus) button.focus();
      }
    }
    button.addEventListener('click',()=>toggle(panel.hidden,true));
    $('.close').addEventListener('click',()=>toggle(false,true));
    $('.settings').addEventListener('click',()=>settings(config.hidden));
    slot.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&!panel.hidden){e.preventDefault();e.stopPropagation();toggle(false,true);}
    });
    addEventListener('resize',()=>fitPanel(true),{passive:true});
    host.addEventListener('pointermove',()=>fitPanel(),{passive:true});
    $('.open-google').addEventListener('click',()=>{if(endpoint)GM_openInTab(endpoint,{active:true});});
    config.addEventListener('submit',e=>{
      e.preventDefault();
      const u=url($('#endpoint').value,'endpoint'),b=url($('#book').value,'book');
      if(!u||!b){setStatus('Проверьте ссылки: Google Apps Script /exec и Google Sheets.',true);return;}
      cancel();out.replaceChildren();endpoint=u;book=b;GM_setValue('clientHistoryEndpoint',u);GM_setValue('clientHistoryBook',b);
      settings(false);setStatus('Настройки сохранены. Введите ID клиента.');client.focus();
    });
    const element=(tag,txt,css,parent)=>{const el=document.createElement(tag);el.textContent=txt;if(css)el.className=css;parent.append(el);return el;};
    function draw(data,time){
      const fragment=document.createDocumentFragment();
      names.forEach((name,i)=>{
        const list=data.groups[i], section=element('section','','',fragment);
        element('h3',name+' · '+list.length,'',section);
        if(!list.length)element('p','Не найдено по этому ID','none',section);
        list.forEach(r=>{
          const card=element('article','','',section);
          const color=i===0&&Object.hasOwn(outcomes,r.outcome)?r.outcome:'unknown';
          element('span',i===0?outcomes[color]:i===1?'Есть запись в потерях':'Есть запись в списке','tag '+color,card);
          const facts=[r.project,r.amount,r.date].filter(v=>typeof v==='string'&&v).join(' · ');
          if(facts)element('p',facts,'',card);
          if(i<2)element('p','Причина: '+(r.reason||'не указана'),'',card);
          if(i===0)element('p','Комментарий: '+(r.comment||'не указан'),'',card);
          if(i===2&&r.note)element('p',r.note,'',card);
          if(typeof r.link==='string'&&Number.isInteger(r.row)&&url(r.link,'book')===book){
            const a=element('a','Открыть строку '+r.row,'',card); a.href=r.link;a.target='_blank';a.rel='noopener noreferrer';
          }
        });
      });
      out.replaceChildren(fragment);
      setStatus('Найдено записей: '+data.groups.reduce((n,g)=>n+g.length,0)+' · '+new Intl.NumberFormat('ru',{maximumFractionDigits:1}).format((performance.now()-time)/1000)+' с');
    }
    search.addEventListener('submit',e=>{
      e.preventDefault();cancel();out.replaceChildren();
      if(!endpoint||!book){settings(true);setStatus('Сначала добавьте обе ссылки в настройках.',true);return;}
      const id=client.value.trim();
      if(!/^\d{1,30}$/.test(id)){setStatus('Введите точный ID клиента (только цифры).',true);return;}
      const current=revision,time=started();
      submit.disabled=true;submit.textContent='Поиск…';setStatus('Проверяем три вкладки…');
      function finish(fn){
        if(current!==revision||panel.hidden)return;
        active=null;submit.disabled=false;submit.textContent='Найти';fn();
        if(!root.activeElement && parentRoot.activeElement === slot)client.focus({preventScroll:true});
      }
      try{
        active=GM_xmlhttpRequest({method:'POST',url:endpoint,headers:{'Content-Type':'application/json; charset=utf-8'},data:JSON.stringify({op:'lookup',book,id}),timeout:20000,
          onload:r=>finish(()=>{
            if(r.status===404||r.status===405){setStatus('[DEPLOYMENT] Проверьте ссылку /exec и обновите тестовый Apps Script.',true);return;}
            if(r.status===401||r.status===403){setStatus(authError,true);settings(true);return;}
            if(r.status!==200){setStatus('[GOOGLE_HTTP] Google вернул ошибку '+r.status+'. Поиск не завершён.',true);return;}
            let data;
            try{data=JSON.parse(r.responseText);}catch{
              if(/Ссылка на рабочую таблицу|Apps Script.*function.*not found|Script function not found|doPost/i.test(r.responseText||'')){
                setStatus('[DEPLOYMENT] Ссылка открывает старую версию. Обновите тестовый Code.gs и создайте новую версию.',true);
              }else{setStatus(authError,true);settings(true);}
              return;
            }
            if(data?.protocol!==protocol){setStatus('[DEPLOYMENT] Ответ не от тестового сервиса поиска.',true);return;}
            if(data.error){setStatus(String(data.error),true);return;}
            if(data.key!==id||!Array.isArray(data.groups)||data.groups.length!==3||!data.groups.every(g=>Array.isArray(g)&&g.every(r=>r&&typeof r==='object'))){
              setStatus('[RESPONSE] Получен неполный ответ. Это не означает, что записей нет.',true);return;
            }
            draw(data,time);
          }),
          onerror:()=>finish(()=>{setStatus('[CONNECTION] Не удалось получить ответ Google. Проверьте ссылку и доступ.',true);settings(true);}),
          ontimeout:()=>finish(()=>setStatus('[TIMEOUT] Google не ответил за 20 секунд. Попробуйте снова.',true))
        });
      }catch{finish(()=>setStatus('[CONNECTION] Tampermonkey не смог отправить запрос.',true));}
    });
    return {close:()=>toggle(false),fit:()=>fitPanel()};
  }

  function mount() {
    if (document.getElementById(HOST_ID)) return;
    if (ui) { document.body.append(ui.host); return; }
    const host = document.createElement('div'); host.id = HOST_ID;
    host.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:calc(100vw - 20px)';
    const root = host.attachShadow({mode:'closed'});
    root.innerHTML = `<style>
      :host{color-scheme:dark} *{box-sizing:border-box}
      section{font:12px system-ui,sans-serif;color:#eaf0ff;background:#202638;border:1px solid #526381;border-radius:12px;padding:8px 10px;box-shadow:0 5px 22px #0006;width:max-content;min-width:min(440px,calc(100vw - 20px));max-width:calc(100vw - 20px)}
      form{display:flex;gap:6px;margin:0} input{flex:1;min-width:0;background:#131a29;color:#fff;border:1px solid #526381;border-radius:6px;padding:8px}
      button{border:0;border-radius:6px;padding:7px 11px;cursor:pointer;font:600 12px system-ui;background:#8bb9ff;color:#111827}button:disabled{opacity:.5;cursor:default}
      [hidden]{display:none!important}.rows-group{display:inline-flex;align-items:center;gap:4px;flex:none;border-left:1px solid #526381;padding-left:4px}.history-toggle{background:#354e76;color:#eaf0ff}.history-toggle[aria-expanded=true]{background:#a6c7fc;color:#111827}.history-slot{margin-top:8px;contain:inline-size}
      .settings{background:#35425a;color:white;padding:7px} .details{display:block;margin-top:6px}.preview{contain:inline-size;margin:0;font-size:12px;line-height:1.4;color:#c7d7f1;min-width:0;overflow-wrap:anywhere}.actions{display:flex;align-items:center;justify-content:space-between;gap:3px;flex-wrap:nowrap;margin-top:5px;overflow-x:auto;scrollbar-width:thin}.actions button{flex:none;white-space:nowrap}.fun,.check{font-size:13px;padding:8px 10px}.fun{background:#65d68a;color:#102719}.check{background:#f4cb57;color:#27200a} .status{contain:inline-size;margin:4px 0 0;font-size:11px;overflow-wrap:anywhere} :focus-visible{outline:2px solid #fff;outline-offset:2px}
    </style><section aria-label="Save matching ticket"><header class="dragbar" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">Payment reviews <button class="collapse" type="button" aria-label="Свернуть">−</button></header><div class="review-body"><form><input aria-label="HelpDesk ticket link" placeholder="Paste ticket link…" type="url" required><button class="go" type="submit">GO</button><button class="settings" type="button" title="Connection settings" aria-label="Connection settings">⚙</button></form><div class="details"><p class="preview"></p><div class="actions"><button class="fun" type="button" disabled title="Copy client ID and open backoffice">ФУНДИСТ</button><button class="check" type="button" disabled title="Open receipt and Fundist in background; compare Payee">ЧЕК+ФУН</button><button class="compare" type="button" disabled>СВЕРИТЬ</button><span class="rows-group"><button class="rows100" type="button" title="Обновить список: 100 строк на странице">Обновить</button><button class="history-toggle" type="button" aria-expanded="false" aria-controls="review-client-history">История клиента</button></span></div></div><div id="review-client-history" class="history-slot" hidden></div><p class="status" role="status" aria-live="polite"></p></div></section>`;
    ui = {host, ticket:root.querySelector('input'), go:root.querySelector('.go'), fun:root.querySelector('.fun'), check:root.querySelector('.check'), compare:root.querySelector('.compare'), preview:root.querySelector('.preview'), status:root.querySelector('.status')};
    makeDraggable(host,root.querySelector('.dragbar'));
    ui.history=mountClientHistory(host,root,root.querySelector('.history-slot'),root.querySelector('.history-toggle'));
    root.querySelector('.collapse').onclick = e => {
      const body=root.querySelector('.review-body'); body.hidden=!body.hidden; if (body.hidden) ui.history.close(); e.currentTarget.textContent=body.hidden?'+':'−';
    };
    root.querySelector('.rows100').onclick=()=>location.assign(reviewPage100(location.href));
    ui.ticket.value = GM_getValue('draft', '');
    ui.ticket.addEventListener('input', () => GM_setValue('draft', ui.ticket.value));
    root.querySelector('form').addEventListener('submit', e => { e.preventDefault(); save(); });
    root.querySelector('.settings').addEventListener('click', settings);
    ui.fun.addEventListener('click', () => openBackoffice());
    ui.check.addEventListener('click', () => openBackoffice(true));
    ui.compare.addEventListener('click', openComparisonOnly);
    document.body.append(host);
  }

  function refresh() {
    if (!document.body) return;
    const onPage = location.pathname.replace(/\/$/, '') === ROUTE;
    if (!onPage) { closeComparison(); if (ui) { ui.history.close(); if (!ui.host.hidden) ui.host.hidden = true; } current = null; return; }
    mount(); if (ui.host.hidden) ui.host.hidden = false;
    try {
      current = readReservation();
      if (comparison && comparison.record !== JSON.stringify(current)) closeComparison();
      else if (comparison) comparison.update();
      // Keep the input inside the drawer's focus boundary while it is open.
      if (activePanel && ui.host.parentElement !== activePanel) activePanel.append(ui.host);
      const text = `Reservation #${current.reservation} · W ${current.withdrawal} · D ${current.deposit} · User ${current.client} · ${current.project} · Сумма ${current.amount}`;
      if (ui.preview.textContent !== text) ui.preview.textContent = text;
      ui.go.disabled = busy;
      try {
        backofficeURL(current);
        ui.fun.disabled = busy;
        ui.check.disabled = busy; ui.compare.disabled = busy;
        ui.fun.title = 'Copy client ID and open ' + current.project + ' backoffice';
      } catch (error) {
        ui.fun.disabled = true;
        ui.check.disabled = true; ui.compare.disabled = true;
        ui.fun.title = error.message;
      }
    } catch (error) {
      current = null;
      closeComparison();
      const parent = activePanel || document.body;
      if (ui.host.parentElement !== parent) parent.append(ui.host);
      if (ui.preview.textContent !== error.message) ui.preview.textContent = error.message;
      ui.go.disabled = true;
      ui.fun.disabled = true;
      ui.check.disabled = true; ui.compare.disabled = true;
    }
  }

  GM_registerMenuCommand('Connect to TEST spreadsheet', settings);
  refresh();
  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; refresh(); });
  }).observe(document.documentElement, {childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['aria-expanded','hidden','open','data-state']});
  window.addEventListener('popstate', refresh);
})();

// Withdrawal and Jira module; its widget is limited to the withdrawals route.
(() => {
  'use strict';
  const PATH = '/frontoffice/matching/withdrawals';
  const ID = 'matching-withdrawals-helper';
  const PM_TAG = 'HUBBLEPAY_SBP_RUB_PAY_OUT';
  const BO_HOSTS = {cat:'cc',gama:'gm',daddy:'dy',mers:'mr',r7:'rs',kent:'kn',kometa:'kt',arkada:'ak'};
  function normalizeProject(value) {
    const name = String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
    return /^(?:cat|cc|cat casino)(?:\s*\(cc\))?$/.test(name) ? 'cat' : name;
  }
  function profileURL(project, client) {
    const name = normalizeProject(project);
    const host = Object.hasOwn(BO_HOSTS, name) ? BO_HOSTS[name] : null;
    if (!host || !/^\d+$/.test(client)) throw new Error('Проверьте Project и Player ID');
    return `https://${host}.boadmin.org/ru/Users/Summary/${client}`;
  }
  // CSC withdrawal references contain the underlying PSP transaction ID in the middle.
  function jiraTransactionToken(raw) {
    const token = String(raw || '').trim().replace(/\s+/g, '');
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(token)) throw new Error('Проверьте Токен PSP');
    const csc = token.match(/^CSC-(\d+)-(\d+)$/i);
    return csc ? csc[1] : token;
  }
  function withdrawalReference(pathname) {
    const match = pathname.match(/^\/frontoffice\/matching\/withdrawals\/([^/]+)\/?$/);
    if (!match) return '';
    try {
      const token = decodeURIComponent(match[1]);
      jiraTransactionToken(token);
      return token;
    } catch (_) { return ''; }
  }
  function vipFromTags(tags) {
    if (!tags.length) return 'None';
    return tags.some(t => t.replace(/[×✕✖]+$/g, '').trim().toUpperCase() === 'VIP') ? 'Yes' : 'No';
  }
  function sameBoProfile(actual, expected) {
    const a = new URL(actual), b = new URL(expected);
    const host = h => h === 'backoffice.kent.casino' ? 'kn.boadmin.org' : h;
    return a.protocol === 'https:' && b.protocol === 'https:' && host(a.hostname) === host(b.hostname) && a.port === b.port &&
      a.pathname.replace(/\/$/, '') === b.pathname.replace(/\/$/, '');
  }
  function readBoTags(doc, client) {
    if (normalize(doc.querySelector('#SummaryUserId')?.textContent) !== client) return [];
    // Verified on both R7 and Kent. The remove cross is a CSS icon, not tag text.
    return [...doc.querySelectorAll('.fun-page-header__status-btn .name[id^="Statuses-"]')]
      .map(e => normalize(e.textContent)).filter(Boolean);
  }
  const PROJECTS = ['Cat', 'Gama', 'Daddy', 'Mers', 'R7', 'Kent', 'Kometa', 'Arkada'];
  const normalize = s => String(s || '').replace(/\s+/g, ' ').trim();
  const visible = e => !!e.getClientRects().length;

  function money(raw) {
    let s = normalize(raw).replace(/\s|RUB|₽/gi, '');
    if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) s = s.replace(/,/g, '');
    else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new Error('Проверьте сумму: ' + raw);
    const [whole, fraction = ''] = s.split('.');
    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    if (!Number.isSafeInteger(cents)) throw new Error('Слишком большая сумма');
    return cents;
  }
  function amount(cents) { return (cents / 100).toFixed(2).replace(/\.00$/, ''); }
  function approvedAmount(read) {
    // Prefer the new field. A difference badge is not part of the amount.
    const raw = read('Approved amount') || read('Paid');
    const match = String(raw || '').trim().match(/^(\d[\d ,.\u00a0\u202f]*\s*(?:RUB|₽))(?=\s|$)/i);
    const value = match ? match[1] : String(raw || '').trim();
    try { return amount(money(value)); } catch (_) { return ''; }
  }
  function dateValue(raw, now = new Date()) {
    const pad = n => String(n).padStart(2, '0');
    if (/^(Yesterday|Today|Вчера|Сегодня)(?:\s|$)/i.test(raw)) {
      const d = new Date(now);
      if (/^(Yesterday|Вчера)/i.test(raw)) d.setDate(d.getDate() - 1);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }
    let m = String(raw).match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = String(raw).match(/\b(\d{2})\.(\d{2})\.(\d{4})\b/);
    if (m) return `${m[3]}-${m[2]}-${m[1]}`;
    return '';
  }
  function description(d) {
    const date = d.created.split('-').reverse().join('.');
    return `Дата заявки: ${date}\n\nзаявка: ${d.requested}\nвыплатили: ${d.paid}\n\nВернуть на баланс: ${amount(money(d.requested) - money(d.paid))}\n\nТокен ФУН: ${d.fun}\nТокен PSP: ${d.psp}`;
  }
  function filterURL(href, action, now = new Date()) {
    const u = new URL(href); u.pathname = PATH;
    if (action === 'balance') u.searchParams.set('status', 'PARTIALLY_COVERED,CLOSED_WITH_BALANCE');
    else {
      const start = new Date(now); start.setDate(start.getDate() + (action === 'yesterday' ? -1 : 0));
      start.setHours(0, 0, 0, 0); const end = new Date(start); end.setHours(23, 59, 59, 0);
      u.searchParams.set('createdAtFrom', start.toISOString()); u.searchParams.set('createdAtTo', end.toISOString());
    }
    u.searchParams.set('size', '100'); u.searchParams.set('page', '1'); u.hash = '';
    return u.href;
  }

  // Read only a small label/value container; never take values from the bids table.
  function readLabel(label, doc = document) {
    const labels = [...doc.querySelectorAll('span,div,dt,label,p')].filter(e =>
      visible(e) && normalize(e.textContent) === label && !e.closest('table,#' + ID));
    const values = new Set();
    for (const el of labels) {
      let box = el.parentElement;
      for (let i = 0; i < 2 && box; i++, box = box.parentElement) {
        const text = (box.innerText || '').trim();
        if (text.startsWith(label) && text.length < label.length + 120) {
          const value = text.slice(label.length).trim();
          if (value) { values.add(value); break; }
        }
      }
    }
    return values.size === 1 ? [...values][0] : '';
  }
  const css = `:host{font:12px system-ui,sans-serif;color:#eaf0ff}*{box-sizing:border-box}section{font-size:14px;background:#202638;border:1px solid #526381;border-radius:12px;padding:6px 9px;box-shadow:0 5px 22px #0006;width:max-content;max-width:calc(100vw - 20px)}header{display:flex;align-items:center;justify-content:space-between;font-weight:650}.row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:7px}.body{display:flex;align-items:center;gap:10px;border-top:1px solid #44516b;margin-top:5px;padding-top:6px}.body[hidden]{display:none}.group{min-width:0}.group+.group{border-left:1px solid #526381;padding-left:10px}.group .caption{margin-bottom:4px}.group .row{flex-wrap:nowrap}@media(max-width:510px){.body{flex-wrap:wrap}}.group .row{margin-top:0;gap:4px;flex:1}.group .withdrawal-tools-row{gap:12px;flex-wrap:wrap}.collection-header{gap:12px;margin-bottom:4px}.collection-header h2{margin:0}.collection-header button{flex:none}.caption{color:#b8c9e6;font-size:13px;flex:0 0 44px}section button{padding:5px 8px;font-size:13px;white-space:nowrap}section header button{padding:3px 8px}button{border:0;border-radius:6px;padding:7px 11px;cursor:pointer;font:600 12px system-ui;background:#35425a;color:white}button:hover{filter:brightness(1.15)}button:disabled{opacity:.45;cursor:default}.green{background:#65d68a;color:#102719}.red{background:#ba3949;color:white}.blue{background:#8bb9ff;color:#111827}input,select{width:100%;background:#151b2a;color:white;border:1px solid #526381;border-radius:5px;padding:7px;font:13px system-ui}label{display:block;margin-top:9px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}dialog{color:#eaf0ff;background:#202638;border:1px solid #526381;border-radius:12px;width:580px;max-width:95vw;max-height:90vh;overflow:auto}dialog::backdrop{background:#0009}p{line-height:1.5}pre{white-space:pre-wrap;background:#151b2a;padding:10px}a{color:#8bb9ff}.status{color:#ffcf91;white-space:pre-wrap}:focus-visible{outline:2px solid white;outline-offset:2px}`;
  function button(root, text, fn, cls = '') {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.className = cls;
    b.addEventListener('click', fn); root.append(b); return b;
  }
  function popup(root, action) {
    root.querySelector('dialog')?.remove();
    const withdrawal = withdrawalReference(location.pathname);
    if (!withdrawal) return;
    const transaction = jiraTransactionToken(withdrawal);
    const dlg = document.createElement('dialog');
    dlg.innerHTML = `<form><header>${action === 'partial' ? 'Част. Отмена' : 'Полная Отмена'}</header><p>Проверьте данные. Скопируйте Merchant Transaction ID из транзакции в Токен ФУН.</p><a target="_blank" rel="noopener">Открыть транзакцию ↗</a><div class="grid"></div><pre></pre><p class="status" role="status"></p><div class="row"></div></form>`;
    dlg.querySelector('a').href = location.origin + '/frontoffice/transactions/' + encodeURIComponent(transaction);
    const fields = {};
    const rawAmount = readLabel('Amount'), paidAmount = approvedAmount(readLabel);
    const cleanMoney = s => { try { return amount(money(s)); } catch { return ''; } };
    const specs = [['client','Player ID',readLabel('User ID')],['project','Project / Brand',readLabel('Brand')],['created','Дата заявки',dateValue(readLabel('Created')),'date'],['requested',action === 'full' ? 'Withdrawal Amount' : 'Requested withdrawal amount',cleanMoney(rawAmount)],...(action === 'partial' ? [['paid','Actual withdrawal amount',paidAmount]] : []),['psp','Токен PSP',transaction],['fun','Токен ФУН / Merchant Transaction ID','']];
    for (const [key, title, value, type] of specs) {
      const label = document.createElement('label'); label.textContent = title;
      const input = document.createElement('input'); input.type = type || 'text'; input.value = value; input.required = true;

      label.append(input); dlg.querySelector('.grid').append(label); fields[key] = input;
    }
    const vipBox = document.createElement('div');
    vipBox.innerHTML = '<label>Player VIP<select><option>None</option><option>Yes</option><option>No</option></select></label><div class="vip-actions"></div><small role="status">Проверка необязательна</small>';
    dlg.querySelector('.grid').append(vipBox);
    const vipSelect = vipBox.querySelector('select'); fields.vip = vipSelect;
    const vipStatus = vipBox.querySelector('small');
    let vipRequest = null;
    const cancelVip = () => {
      if (vipRequest) { clearInterval(vipRequest.timer); GM_deleteValue(vipRequest.key); vipRequest = null; }
    };
    vipSelect.addEventListener('change', () => { cancelVip(); vipStatus.textContent = 'Выбрано вручную'; });
    for (const key of ['client','project']) fields[key].addEventListener('input', () => {
      cancelVip(); vipSelect.value = 'None'; vipStatus.textContent = 'Клиент изменён — проверьте VIP заново';
    });
    dlg.addEventListener('close', cancelVip);
    button(vipBox.querySelector('.vip-actions'), 'Проверить VIP в BO ↗', () => {
      try {
        cancelVip();
        const client = fields.client.value.trim(), project = fields.project.value.trim();
        const url = profileURL(project, client), nonce = crypto.randomUUID(), key = 'matching-vip-' + nonce;
        GM_setValue(key, {client, url, timestamp:Date.now()});
        vipStatus.textContent = 'Жду теги из BO… При необходимости войдите в аккаунт.';
        const timer = setInterval(() => {
          if (!dlg.isConnected || !dlg.open) { cancelVip(); return; }
          const result = GM_getValue(key);
          if (result && result.client === client && result.url === url && ['Yes','No'].includes(result.vip)) {
            vipSelect.value = result.vip;
            vipStatus.textContent = result.vip === 'Yes' ? 'BO: найден тег VIP' : 'BO: среди прочитанных тегов нет VIP';
            cancelVip();
          } else if (!result || result.error || Date.now() - result.timestamp > 5 * 60000) {
            cancelVip(); vipStatus.textContent = 'Нет результата. Проверьте профиль и выберите Yes / No вручную.';
          }
        }, 700);
        vipRequest = {key, timer};
        GM_openInTab(url + '#matching-vip=' + nonce, {active:true});
      } catch (err) { vipStatus.textContent = err.message; }
    });
    const collect = () => {
      const d = Object.fromEntries(Object.entries(fields).map(([k, el]) => [k, el.value.trim()]));
      d.project = PROJECTS.find(p => p.toLowerCase() === normalizeProject(d.project)) || d.project;
      d.method = PM_TAG;
      if (!/^\d+$/.test(d.client)) throw new Error('Проверьте Player ID');
      d.psp = jiraTransactionToken(d.psp);
      if (d.psp !== transaction) throw new Error('Токен PSP не совпадает с открытой заявкой');
      if (!PROJECTS.includes(d.project)) throw new Error('Неизвестный Project / Brand');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.created)) throw new Error('Укажите дату создания');
      if (!d.fun) throw new Error('Укажите Токен ФУН');
      const requested = money(d.requested);
      const paid = action === 'partial' ? money(d.paid) : null;
      if (!requested) throw new Error('Проверьте Withdrawal Amount');
      if (paid !== null && paid > requested) throw new Error('Проверьте Amount и Paid');
      d.requested = amount(requested); if (paid !== null) d.paid = amount(paid); d.action = action; d.timestamp = Date.now();
      d.summary = `${d.client} ${d.project} / ${d.method}`; d.description = action === 'partial' ? description(d) :
        `Дата заявки: ${d.created.split('-').reverse().join('.')}\nДата отмены: ${new Date().toLocaleDateString('ru-RU')}\nМетод: ${d.method}\nТокен ФУН: ${d.fun}\nТокен PSP: ${d.psp}`;
      return d;
    };
    dlg.querySelector('form').addEventListener('input', () => {
      try { const d = collect(); dlg.querySelector('pre').textContent = d.summary + '\n\n' + d.description; }
      catch { dlg.querySelector('pre').textContent = 'Заполните поля для предпросмотра.'; }
    });
    const row = dlg.querySelector('.row');
    button(row, 'Закрыть', () => dlg.close());
    const go = button(row, 'Открыть Jira и заполнить', () => {}, 'blue'); go.type = 'submit';
    dlg.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      try {
        if (withdrawalReference(location.pathname) !== withdrawal) throw new Error('Заявка изменилась. Откройте окно заново.');
        const d = collect(); const nonce = crypto.randomUUID();
        GM_setValue('matching-draft-' + nonce, d);
        GM_openInTab('https://tasks.deltasystem.tech/servicedesk/customer/portal/22/create/' + (action === 'partial' ? '894' : '1170') + '#matching-draft=' + nonce, {active:true});
        dlg.close();
      } catch (err) { dlg.querySelector('.status').textContent = err.message; }
    });
    root.append(dlg); dlg.showModal(); fields.fun.focus();
  }


  function makeDraggable(host, handle) {
    handle.style.cursor = 'move'; handle.style.touchAction = 'none';
    let start;
    handle.addEventListener('pointerdown', e => {
      if(e.button !== 0 || e.target.closest('button,input,a')) return;
      const r=host.getBoundingClientRect(); start={x:e.clientX,y:e.clientY,left:r.left,top:r.top};
      handle.setPointerCapture(e.pointerId); e.preventDefault();
    });
    handle.addEventListener('pointermove', e => {
      if(!start) return;
      host.style.transform='none';
      host.style.left=Math.max(0,Math.min(innerWidth-host.offsetWidth,start.left+e.clientX-start.x))+'px';
      host.style.top=Math.max(0,Math.min(innerHeight-handle.offsetHeight,start.top+e.clientY-start.y))+'px';
    });
    handle.addEventListener('pointerup',()=>{start=null;});
    handle.addEventListener('pointercancel',()=>{start=null;});
  }

  function sync() {
    const onPage = location.pathname === PATH || location.pathname.startsWith(PATH + '/');
    let host = document.getElementById(ID);
    if (!onPage) { host?.remove(); return; }
    if (!host) {
      host = document.createElement('div'); host.id = ID;
      host.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:2147483646;max-width:calc(100vw - 20px)';
      const root = host.attachShadow({mode:'open'});
      root.innerHTML = `<style>${css}</style><section><header>Moon - Matching Helper · Withdrawals</header><div class="body"><div class="group"><div class="caption" title="100 строк на странице">Time</div><div class="row time"></div></div><div class="group"><div class="caption" title="Откройте конкретную заявку">Отмена</div><div class="row cancel"></div></div></div></section>`;
      makeDraggable(host,root.querySelector('header'));
      button(root.querySelector('header'), '−', e => { const body = root.querySelector('.body'); body.hidden = !body.hidden; e.currentTarget.textContent = body.hidden ? '+' : '−'; });
      for (const [label, action] of [['Вчера','yesterday'],['Сегодня','today'],['Остатки','balance']]) button(root.querySelector('.time'), label, () => location.assign(filterURL(location.href, action)));
      button(root.querySelector('.cancel'), 'Част. Отмена', () => popup(root, 'partial'), 'green');
      button(root.querySelector('.cancel'), 'Полная Отмена', () => popup(root, 'full'), 'red');
      const collection = document.createElement('div');
      collection.className = 'group';
      const tools = document.createElement('div');
      tools.className = 'row withdrawal-tools-row';
      collection.append(tools);
      root.querySelector('.body').append(collection);
      const collect = button(tools, 'Сбор выводов', () => openCollection(root), 'blue');
      collect.setAttribute('aria-haspopup', 'dialog');
      document.body.append(host);
    }
    host.shadowRoot.querySelectorAll('.cancel button').forEach(b => { b.disabled = !withdrawalReference(location.pathname); });
  }

  function collectionRange(choice, from, to, now = Date.now()) {
    const end = choice === 'custom' ? Date.parse(to) : now;
    const start = choice === 'custom' ? Date.parse(from) : end - Number(choice) * 3600000;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || end > now) {
      throw new Error('Укажите корректный диапазон дат создания.');
    }
    return [new Date(start).toISOString(), new Date(end).toISOString()];
  }

  const COLLECTION_PAGE_SIZE = 100;

  function collectionPage(href, range, page) {
    const url = new URL(PATH, href);
    const current = new URL(href);
    for (const [key, value] of current.searchParams) {
      if (/^(brand|brandId|brands)(\[\])?$/.test(key)) url.searchParams.append(key, value);
    }
    for (const [key, value] of Object.entries({createdAtFrom: range[0], createdAtTo: range[1], page,
      size: COLLECTION_PAGE_SIZE, sort: 'createdAt', order: 'desc', status: 'CLOSED_WITH_BALANCE'})) {
      url.searchParams.set(key, value);
    }
    return url;
  }

  function collectionRows(doc, page, origin) {
    const tables = [...doc.querySelectorAll('table')];
    const table = tables.find(t => {
      const labels = [...t.querySelectorAll('thead th')].map(h => normalize(h.innerText).toLowerCase());
      return ['withdrawal', 'brand', 'status'].every(label => labels.includes(label));
    });
    if (!table) return null;
    const labels = [...table.querySelectorAll('thead th')].map(h => normalize(h.innerText).toLowerCase());
    const range = doc.body.innerText.match(/(?:^|\n)\s*([\d,]+)\s*[–-]\s*([\d,]+)\s+of\s+([\d,]+)\s*(?:\n|$)/);
    if (!range) return null;
    const [first, last, total] = range.slice(1).map(value => Number(value.replace(/,/g, '')));
    if (total === 0 && first === 0 && last === 0) return {rows: [], total};
    if (first !== (page - 1) * COLLECTION_PAGE_SIZE + 1 || last !== Math.min(page * COLLECTION_PAGE_SIZE, total)) return null;
    const rows = [...table.querySelectorAll('tbody tr')].map(tr => {
      const cell = label => tr.cells[labels.indexOf(label)];
      const href = cell('withdrawal')?.querySelector('a[href]')?.href;
      if (!href) return null;
      const link = new URL(href);
      const id = withdrawalReference(link.pathname);
      const project = normalize(cell('brand')?.innerText);
      const status = normalize(cell('status')?.innerText);
      if (link.origin !== origin || !id || !project || !status) return null;
      return {id, href: link.origin + link.pathname, project, status};
    });
    return rows.length === last - first + 1 && rows.every(Boolean) ? {rows, total} : null;
  }

  function collectionTransactionId(id) {
    return /^CSC-(\d+)-\d+$/i.exec(id)?.[1] ?? (/^\d+$/.test(id) ? id : null);
  }

  function collectionField(doc, label, valid) {
    const values = new Set();
    for (const term of doc.querySelectorAll('dt,[role="term"]')) {
      if (!label.test(normalize(term.innerText))) continue;
      const definition = term.nextElementSibling;
      if (!definition?.matches('dd,[role="definition"]')) continue;
      const value = normalize(definition.querySelector('a')?.innerText || definition.innerText);
      if (valid(value)) values.add(value);
    }
    return values.size === 1 ? [...values][0] : values.size > 1 ? '' : null;
  }

  function collectionMerchant(doc) {
    return collectionField(doc, /^merchant (tx|transaction) id$/i,
      value => /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(value) && !/^(N\/A|None)$/i.test(value));
  }

  function readCollectionMerchant(readPage, id, href) {
    const opened = new WeakSet();
    return readPage(new URL('/frontoffice/transactions/' + id, href), doc => {
      const value = collectionMerchant(doc);
      if (value !== null) return value;
      const toggle = [...doc.querySelectorAll('button,[role="button"]')].find(el => /^additional fields$/i.test(normalize(el.innerText)));
      if (toggle && toggle.getAttribute('aria-expanded') !== 'true' && !opened.has(toggle)) {
        opened.add(toggle);
        toggle.click();
      }
      return null;
    });
  }

  async function readCollectionAmounts(readPage, url) {
    let requested = '', paid = '';
    try {
      return await readPage(url, doc => {
        const read = label => readLabel(label, doc);
        try { requested = amount(money(read('Amount'))); } catch { requested = ''; }
        paid = approvedAmount(read);
        return requested && paid ? {requested, paid} : null;
      });
    } catch (error) {
      if (!['fields-timeout','page-timeout'].includes(error.code)) throw error;
      return {requested, paid};
    }
  }

  function collectionReader(signal) {
    const frame = document.createElement('iframe');
    frame.title = 'Чтение данных MovePay';
    // Keep MovePay inside this frame even if a redirect tries to navigate the main page.
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    frame.style.cssText = 'position:fixed;left:-12000px;width:1600px;height:900px;pointer-events:none';
    document.body.append(frame);
    const close = () => frame.remove();
    signal.addEventListener('abort', close, {once:true});
    let hasNavigated = false;
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    async function readPage(url, read) {
      if (hasNavigated) await pause(1000);
      signal.throwIfAborted();
      let previousDocument;
      try { previousDocument = frame.contentDocument; } catch (_) {}
      hasNavigated = true;
      frame.src = url.href;
      let previous, stable = 0;
      let reachedPage = false;
      for (let attempt = 0; attempt < 48; attempt++) {
        signal.throwIfAborted();
        let doc;
        try {
          const actual = new URL(frame.contentWindow.location.href);
          if (actual.origin === url.origin && actual.pathname === url.pathname &&
              [...url.searchParams].every(([key, value]) => actual.searchParams.getAll(key).includes(value))) {
            const currentDocument = frame.contentDocument;
            if (currentDocument !== previousDocument) doc = currentDocument;
          }
        } catch (_) { /* The app may redirect to sign-in. */ }
        reachedPage ||= Boolean(doc?.body);
        const result = doc?.body ? read(doc) : null;
        const signature = result == null ? null : JSON.stringify(result);
        stable = signature !== null && signature === previous ? stable + 1 : 0;
        if (stable >= 2) return result;
        previous = signature;
        await pause(250);
      }
      const error = new Error(reachedPage ? 'Данные не появились за 12 секунд.' : 'Страница не открылась. Проверьте сеанс MovePay.');
      error.code = reachedPage ? 'fields-timeout' : 'page-timeout';
      throw error;
    }
    return {readPage, close: () => { signal.removeEventListener('abort', close); close(); }};
  }

  async function scanCollection(href, range, readPage, report) {
    const scans = [];
    for (let pass = 1; pass <= 2; pass++) {
      const records = new Map();
      let total;
      for (let page = 1; total === undefined || (page - 1) * COLLECTION_PAGE_SIZE < total; page++) {
        const url = collectionPage(href, range, page);
        report(`Проверка ${pass}/2 · страница ${page}`);
        const result = await readPage(url, doc => collectionRows(doc, page, url.origin));
        total ??= result.total;
        if (total !== result.total) throw new Error('Список изменился во время чтения. Повторите поиск.');
        for (const row of result.rows) records.set(row.id, row);
      }
      if (records.size !== total) throw new Error('Список изменился или содержит повторы. Повторите поиск.');
      scans.push(records);
    }
    const [before, after] = scans;
    if (before.size !== after.size || [...after].some(([id, row]) => JSON.stringify(row) !== JSON.stringify(before.get(id)))) {
      throw new Error('Результаты двух проходов отличаются. Повторите поиск.');
    }
    // Keep pagination checks over the complete results, but never open details for another status.
    // MovePay returns newest first. Send the selected withdrawals oldest first.
    return [...after.values()]
      .filter(row => normalize(row.status.replace(/_/g, ' ')).toLowerCase() === 'closed with balance')
      .reverse().map(row => ({...row, status:'Closed with balance'}));
  }

  function withdrawalSheetRequest(action, rows, stamp) {
    const endpoint = GM_getValue('withdrawalTestEndpoint', '');
    const {secret} = GM_getValue('connection', {});
    if (!endpoint) throw new Error('Укажите адрес Apps Script для выводов через «Подключение таблицы».');
    if (!secret) throw new Error('Откройте настройки подключения в виджете Payment reviews.');
    return new Promise((resolve, reject) => GM_xmlhttpRequest({
      method:'POST', url:endpoint, anonymous:true, timeout:90000,
      headers:{'Content-Type':'application/json'},
      data:JSON.stringify({workflow:'withdrawals-test', exclusionColumn:'K', action, secret, rows, stamp}),
      onload(response) {
        try {
          if (response.status !== 200) throw new Error('Google Apps Script недоступен.');
          const result = JSON.parse(response.responseText);
          if (result.workflow !== 'withdrawals-test') {
            throw new Error('Этот адрес отвечает, но не запущена текущая версия приёмника выводов. Обновите версию развёртывания Apps Script.');
          }
          if (!result.ok) throw new Error(result.error || 'Ошибка Google Sheets.');
          if (result.exclusionColumn !== 'K' || !Number.isInteger(result.exclusionCount) || result.exclusionCount < 0) {
            throw new Error('Колонка K не подтверждена. Разверните новую версию Apps Script для выводов.');
          }
          if (!result.amountColumns) throw new Error('Обновите приёмник выводов для сохранения сумм.');
          if (result.jiraPrefillRows !== true) throw new Error('Обновите Apps Script для выводов: эта версия не заполняет строки с заготовками в «Жира».');
          if (result.tab !== 'Джиры Тест' || (!Number.isInteger(result.gid) || result.gid < 0) || !Array.isArray(result.changes) || !result.stamp) throw new Error('Неверный ответ тестовой таблицы.');
          resolve(result);
        } catch (error) {
          reject(error instanceof SyntaxError ? new Error('Проверьте доступ к тестовому Apps Script.') : error);
        }
      },
      onerror:() => reject(new Error('Нет связи с таблицей.')),
      ontimeout:() => reject(new Error('Нет подтверждения от таблицы. Повторите сверку перед сохранением.'))
    }));
  }

  function openCollection(root) {
    root.querySelector('dialog')?.close();
    root.querySelector('dialog')?.remove();
    const dialog = document.createElement('dialog');
    dialog.style.width = '760px';
    const backdrop = document.createElement('style');
    backdrop.textContent = 'dialog.collection-preview::backdrop{background:#0003}';
    dialog.className = 'collection-preview';
    dialog.setAttribute('aria-labelledby', 'moon-collection-title');
    dialog.innerHTML = `<header class="collection-header"><h2 id="moon-collection-title">Выводы · предпросмотр</h2><button class="collection-close" type="button">Закрыть</button></header><label>Создано<select><option value="24">Последние 24 часа</option><option value="12">Последние 12 часов</option><option value="custom">Выбрать даты</option></select></label><div class="grid dates" hidden><label>С<input type="datetime-local" step="1"></label><label>По<input type="datetime-local" step="1"></label></div><p class="zone"></p><div class="row"></div><p class="status" role="status" aria-live="polite"></p><div style="overflow:auto"><table><thead><tr><th>Вывод</th><th>Статус</th><th>Проект</th><th>Айди из фундиста</th><th>Общая сумма</th><th>Выплаченная сумма</th></tr></thead><tbody></tbody></table></div>`;
    const choice = dialog.querySelector('select');
    const dates = dialog.querySelector('.dates');
    const [from, to] = dates.querySelectorAll('input');
    choice.onchange = () => { dates.hidden = choice.value !== 'custom'; dates.style.display = dates.hidden ? 'none' : ''; };
    choice.onchange();
    dialog.querySelector('.zone').textContent = `Часовой пояс: ${Intl.DateTimeFormat().resolvedOptions().timeZone}. Только Closed with balance; используется выбор брендов в MovePay.`;
    const status = dialog.querySelector('.status');
    const table = dialog.querySelector('tbody');
    const controls = dialog.querySelector('.row');
    dialog.append(backdrop);
    let run, plan, sheetBusy = false, partial = false, collected = [];
    const sheetPreview = document.createElement('pre');
    sheetPreview.hidden = true;
    controls.after(sheetPreview);
    function resetPlan() {
      plan = null;
      sheetPreview.hidden = true;
      save.disabled = true;
      repair.disabled = true;
    }
    function renderPlan(result) {
      const labels = {new:'Добавить', update:'Обновить', same:'Без изменений', conflict:'Проверить', excluded:'Пропустить (K)', blockedExisting:'Выделить красным в A'};
      const fields = {1:'Статус', 2:'Проект', 3:'Merchant TX ID', 6:'Общая сумма', 7:'Выплаченная сумма'};
      const counts = Object.entries(labels).map(([kind, label]) => label + ': ' + result.changes.filter(c => c.kind === kind).length);
      const lines = result.changes.filter(c => c.kind !== 'same').map(c => {
        const details = Object.entries(c.fields || {}).map(([k, value]) => {
          const previous = c.before?.[k];
          return fields[k] + ' ' + (previous ? previous + ' → ' : '') + value;
        });
        if (c.reason) details.push(c.reason);
        if (c.addLink) details.push('Добавить ссылку в «Вывод»');
        if (c.jira) details.push('Статус и проект сохранены (есть ссылка в «Жира»)');
        if (c.warnings?.length) details.push('Проверьте ' + c.warnings.join(', '));
        return labels[c.kind] + ' · ' + c.id + (c.row ? ' · строка ' + c.row : '') + ' · ' + details.join(' · ');
      });
      sheetPreview.textContent = ['Джиры Тест', ...(partial ? ['Неполный сбор. В сверку включены только полученные строки.'] : []), result.exclusionCount === 0 ? 'Колонка K: список исключений пуст. Дубликаты по колонке A проверены.' : 'ID в колонке K: ' + result.exclusionCount, counts.join(' · '),
        'Старые неполные строки вне текущего набора: ' + (result.repairs?.length || 0), ...lines].join('\n');
      sheetPreview.hidden = false;
    }
    const start = button(controls, 'Собрать', async () => {
      const controller = new AbortController();
      run = controller;
      start.disabled = compare.disabled = true;
      resetPlan();
      collected = [];
      partial = false;
      table.replaceChildren();
      let reader;
      let completed = false;
      try {
        const range = collectionRange(choice.value, from.value, to.value);
        reader = collectionReader(controller.signal);
        const rows = await scanCollection(location.href, range, reader.readPage, value => { status.textContent = value; });
        let unresolved = 0;
        let consecutiveTimeouts = 0;
        let skipped = 0;
        let missingAmounts = 0;
        for (const [index, row] of rows.entries()) {
          controller.signal.throwIfAborted();
          status.textContent = `Проверка вывода · ${index + 1}/${rows.length}`;
          const id = collectionTransactionId(row.id);
          let token = '';
          let note = 'Неизвестный формат ID';
          let amounts = {requested:'', paid:''};
          if (consecutiveTimeouts >= 2) {
            note = 'Не проверено';
            skipped++;
          } else if (id) {
            amounts = await readCollectionAmounts(reader.readPage, new URL(row.href));
            try {
              token = await readCollectionMerchant(reader.readPage, id, row.href);
              consecutiveTimeouts = 0;
              note = 'Найдены разные Merchant TX ID';
            } catch (error) {
              controller.signal.throwIfAborted();
              if (error.code !== 'fields-timeout' && error.code !== 'page-timeout') throw error;
              consecutiveTimeouts++;
              note = error.code === 'page-timeout' ? 'Транзакция не открылась' : 'Поле не появилось за 12 секунд';
            }
          }
          if (!token) unresolved++;
          if (!amounts.requested || !amounts.paid) missingAmounts++;
          collected.push({id:row.id, status:row.status, project:row.project, merchant:token, ...amounts});
          const line = table.insertRow();
          const link = document.createElement('a');
          link.href = row.href;
          link.target = '_blank';
          link.rel = 'noopener';
          link.textContent = row.id;
          line.insertCell().append(link);
          for (const value of [row.status, row.project, token || note, amounts.requested || '—', amounts.paid || '—']) line.insertCell().textContent = value;
        }
        status.textContent = `Найдено: ${rows.length} · без Merchant TX ID: ${unresolved} · с неполными суммами: ${missingAmounts}` +
          (skipped ? ` · Поиск остановлен после двух сбоев подряд. Не проверено: ${skipped}.` : '');
        completed = true;
      } catch (error) {
        partial = collected.length > 0;
        status.textContent = (controller.signal.aborted ? 'Сбор остановлен.' : error.message) +
          (partial ? ` Неполный сбор: можно сверить полученные строки (${collected.length}).` : '');
      } finally {
        reader?.close();
        run = null;
        start.disabled = false;
        compare.disabled = !completed && !partial;
      }
    }, 'blue');
    const compare = button(controls, 'Сверить с Джиры Тест', async () => {
      if (sheetBusy || run) return;
      resetPlan();
      sheetBusy = start.disabled = compare.disabled = true;
      try {
        status.textContent = 'Сверка с «Джиры Тест»…';
        const result = await withdrawalSheetRequest('preview', collected);
        renderPlan(result);
        plan = result;
        save.disabled = !result.changes.some(c => ['new','update','blockedExisting'].includes(c.kind));
        repair.disabled = !result.repairs?.length;
        status.textContent = 'Проверьте изменения перед сохранением.';
      } catch (error) {
        status.textContent = error.message;
      } finally {
        sheetBusy = start.disabled = compare.disabled = false;
      }
    });
    compare.title = 'Можно проверить исключения K до сбора. После сбора сверка также проверит найденные выводы.';
    const repair = button(controls, 'Проверить старые строки', async () => {
      if (sheetBusy || run || !plan?.repairs?.length) return;
      const candidates = plan.repairs.slice(0, Math.max(0, Math.min(25, 1000 - collected.length)));
      if (!candidates.length) { status.textContent = 'Для проверки старых строк сократите текущий диапазон.'; return; }
      resetPlan();
      run = new AbortController();
      const {signal} = run;
      start.disabled = compare.disabled = true;
      let reader, consecutiveTimeouts = 0;
      const results = [];
      try {
        reader = collectionReader(signal);
        for (const [index, candidate] of candidates.entries()) {
          status.textContent = `Старые строки · ${index + 1}/${candidates.length}`;
          const {id} = candidate;
          const detail = new URL(PATH + '/' + encodeURIComponent(id), location.href);
          let project = '', merchant = '';
          let timedOut = false;
          const recordTimeout = error => {
            signal.throwIfAborted();
            if (!['fields-timeout','page-timeout'].includes(error.code)) throw error;
            timedOut = true;
          };
          if (candidate.project) {
            try {
              project = await reader.readPage(detail, doc =>
                collectionField(doc, /^brand$/i, value => /^[A-Za-z][A-Za-z0-9 ()-]{0,49}$/.test(value)));
            } catch (error) { recordTimeout(error); }
          }
          if (candidate.merchant) {
            try {
              const transaction = collectionTransactionId(id);
              if (transaction) merchant = await readCollectionMerchant(reader.readPage, transaction, detail.href);
            } catch (error) { recordTimeout(error); }
          }
          const amounts = candidate.amounts ? await readCollectionAmounts(reader.readPage, detail) : {};
          if (project || merchant || amounts.requested || amounts.paid) results.push({id, project, merchant, ...amounts});
          consecutiveTimeouts = timedOut ? consecutiveTimeouts + 1 : 0;
          if (consecutiveTimeouts >= 2) break;
        }
        collected.push(...results);
        status.textContent = `Найдены данные для ${results.length} старых строк. Запустите сверку ещё раз.`;
      } catch (error) {
        status.textContent = signal.aborted ? 'Проверка старых строк остановлена.' : error.message;
      } finally {
        reader?.close();
        run = null;
        start.disabled = compare.disabled = false;
      }
    });
    repair.disabled = true;
    const save = button(controls, 'Сохранить в Джиры Тест', async () => {
      if (!plan || sheetBusy || run) return;
      const {stamp} = plan;
      plan = null;
      repair.disabled = true;
      sheetBusy = save.disabled = start.disabled = compare.disabled = true;
      try {
        status.textContent = 'Сохранение в «Джиры Тест»…';
        const result = await withdrawalSheetRequest('save', collected, stamp);
        renderPlan(result);
        status.textContent = 'Сохранено в «Джиры Тест».';
      } catch (error) {
        status.textContent = error.message;
      } finally {
        sheetBusy = start.disabled = compare.disabled = false;
      }
    }, 'green');
    save.disabled = true;
    button(controls, 'Подключение таблицы', () => {
      if (sheetBusy || run) return;
      const review = GM_getValue('connection', {});
      const previous = GM_getValue('withdrawalTestEndpoint', '') ||
        GM_getValue('withdrawalTestConnection', {}).endpoint || '';
      const input = prompt('Адрес отдельного Apps Script для выводов (оканчивается на /exec)', previous);
      if (input === null) return;
      const endpoint = input.trim();
      if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(endpoint) || endpoint === review.endpoint) {
        status.textContent = 'Укажите отдельный адрес для выводов, оканчивающийся на /exec.';
        return;
      }
      GM_setValue('withdrawalTestEndpoint', endpoint);
      resetPlan();
      status.textContent = review.secret ? 'Адрес выводов сохранён. Используется ключ Payment reviews.'
        : 'Адрес выводов сохранён. Добавьте существующий ключ через настройки Payment reviews.';
    });
    button(controls, 'Стоп', () => run?.abort());
    dialog.querySelector('.collection-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { run?.abort(); dialog.remove(); });
    root.append(dialog);
    dialog.showModal();
  }

  function cleanLabel(s) {
    return normalize(s).replace(/\s*\((?:optional|required)\)/gi, '').replace(/\s*\*$/, '').trim().toLowerCase();
  }
  function jiraField(label, fallback) {
    const clean = cleanLabel;
    const lab = [...document.querySelectorAll('label')].find(l => clean(l.textContent) === clean(label));
    const linked = lab?.htmlFor ? document.getElementById(lab.htmlFor) : null;
    return linked || lab?.querySelector('input,textarea,select') || (lab?.closest('.field-group') || lab?.parentElement)?.querySelector('input:not([type=hidden]),textarea,select') || (fallback ? document.getElementById(fallback) || document.querySelector(`[name="${fallback}"]`) : null);
  }
  function setField(el, value) {
    if (!el) return false;
    if (!['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return false;
    if (el.tagName === 'SELECT') {
      const opt = [...el.options].find(o => normalize(o.textContent).toLowerCase() === value.toLowerCase() || (value === 'Success' && normalize(o.textContent) === 'Succes') || (value === 'None' && ['', '-1'].includes(o.value)));
      if (!opt) return false;
      el.value = opt.value;
    } else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    }
    el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true}));
    const w = typeof unsafeWindow === 'undefined' ? window : unsafeWindow;
    const jq = w.AJS?.$ || w.jQuery;
    if (jq) { try { jq(el).trigger('change'); } catch {} }
    return el.tagName === 'SELECT' || el.value === value;
  }
  function fillDescription(value) {
    const el = jiraField('Description', 'description');
    const lab = [...document.querySelectorAll('label')].find(l => cleanLabel(l.textContent) === 'description');
    const group = lab?.closest('.field-group') || lab?.parentElement;
    const selector = '[contenteditable="true"][role="textbox"], .ProseMirror[contenteditable="true"], [contenteditable="true"]';
    let rich = (el?.matches(selector) ? el : el?.querySelector(selector)) || group?.querySelector(selector);
    if (!rich) {
      const candidates = [...document.querySelectorAll('.ak-editor-content-area[contenteditable="true"], .ProseMirror[contenteditable="true"], [contenteditable="true"][role="textbox"]')].filter(visible);
      if (candidates.length === 1) rich = candidates[0];
    }
    const w = typeof unsafeWindow === 'undefined' ? window : unsafeWindow;
    const editor = w.tinymce?.get(el?.id || 'description');
    if (editor) {
      const html = value.split('\n').map(line => '<p>' + (line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') || '<br>') + '</p>').join('');
      editor.setContent(html); editor.save(); editor.fire('change');
      return normalize(editor.getContent({format:'text'})) === normalize(value);
    }
    if (!rich) {
      const iframe = document.querySelector('iframe.tox-edit-area__iframe, .wiki-edit-content iframe, iframe[id*="description"]');
      if (iframe) {
        try { const body = iframe.contentDocument?.body; if (body?.isContentEditable) rich = body; } catch {}
        if (!rich) return false;
      }
    }
    if (rich && visible(rich)) {
      // Native editing updates Jira's rich-editor state, unlike assigning innerText.
      const doc = rich.ownerDocument;
      rich.focus();
      const selection = doc.getSelection(); const range = doc.createRange();
      range.selectNodeContents(rich); selection.removeAllRanges(); selection.addRange(range);
      const inserted = doc.execCommand('insertText', false, value);
      rich.dispatchEvent(new Event('change', {bubbles:true}));
      rich.blur();
      return inserted && normalize(rich.innerText) === normalize(value);
    }
    // Do not count a hidden backing textarea as a filled rich-text editor.
    return el && visible(el) && ['TEXTAREA','INPUT'].includes(el.tagName) ? setField(el, value) : false;
  }
  function startJira() {
    const nonce = location.hash.match(/^#matching-draft=([a-f0-9-]{36})$/)?.[1];
    if (!nonce) return;
    const key = 'matching-draft-' + nonce; const d = GM_getValue(key);
    if (!d || !['partial','full'].includes(d.action) || Date.now() - d.timestamp > 15 * 60000) { if (d) GM_deleteValue(key); return; }
    if (!location.pathname.endsWith('/create/' + (d.action === 'partial' ? '894' : '1170'))) return;
    GM_deleteValue(key); // Keep each draft isolated; a later tab cannot consume another withdrawal.
    const banner = document.createElement('div'); banner.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:2147483647;background:#202638;color:white;border:1px solid #526381;border-radius:8px;padding:12px;max-width:420px;font:13px system-ui';
    const status = document.createElement('p'); banner.append(status);
    const specs = [['Summary',d.summary,'summary'],['Description',d.description,'description'],['Project',d.project],['Player ID',d.client,'customfield_12600'],
      ...(d.action === 'partial' ? [['Player VIP',['Yes','No'].includes(d.vip) ? d.vip : 'None'],['Requested withdrawal amount',d.requested],['Actual withdrawal amount',d.paid],['Currency','RUB'],['Token',d.fun,'customfield_12603'],['PSP Token',d.psp],['PSP',PM_TAG,'customfield_12605'],['Ticket Link','','customfield_12606']] : [['Payment ID',d.fun],['Withdrawal status to return','Success']])];
    const done = new Set(); let stopped = false;
    const fill = () => {
      for (const [label, value, fallback] of specs) {
        if (done.has(label)) continue;
        if (label === 'Description') {
          try { if (fillDescription(value)) done.add(label); } catch {}
          continue;
        }
        const el = jiraField(label, fallback);
        if (setField(el, value)) done.add(label);
      }
      const missing = specs.map(s => s[0]).filter(s => !done.has(s));
      status.textContent = missing.length ? 'Не заполнены: ' + missing.join(', ') + '. Проверьте форму.' : 'Поля заполнены. Проверьте данные и отправьте заявку вручную.';
      return !missing.length;
    };
    button(banner, 'Повторить заполнение', () => { done.clear(); fill(); });
    button(banner, 'Закрыть', () => { stopped = true; banner.remove(); }); document.body.append(banner);
    // Fill each field once as it appears; do not overwrite subsequent user edits.
    let tries = 0; const timer = setInterval(() => { if (stopped || fill() || ++tries >= 40) clearInterval(timer); }, 500);
  }
  function startBoVip() {
    const nonce = location.hash.match(/^#matching-vip=([a-f0-9-]{36})$/)?.[1];
    if (!nonce) return;
    const key = 'matching-vip-' + nonce, request = GM_getValue(key);
    if (!request || Date.now() - request.timestamp > 5 * 60000 || !sameBoProfile(location.href, request.url)) return;
    const note = document.createElement('div');
    note.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:2147483647;background:#202638;color:white;padding:14px;border-radius:8px;font:14px system-ui;max-width:380px';
    note.textContent = 'Matching: читаю VIP-теги клиента…'; document.body.append(note);
    let previous = '', stableSince = Date.now(), attempts = 0;
    const timer = setInterval(() => {
      if (!GM_getValue(key) || !sameBoProfile(location.href, request.url)) { clearInterval(timer); note.remove(); return; }
      const tags = readBoTags(document, request.client);
      const signature = JSON.stringify(tags);
      if (signature !== previous) { previous = signature; stableSince = Date.now(); }
      if (tags.length && Date.now() - stableSince >= 3000 && document.readyState === 'complete') {
        const vip = vipFromTags(tags);
        GM_setValue(key, {...request, vip});
        note.textContent = `Matching: прочитано тегов: ${tags.length}. Player VIP = ${vip}. Результат передан в окно MovePay. Можно вернуться к заявке.`;
        clearInterval(timer); setTimeout(() => note.remove(), 15000);
      } else if (++attempts >= 60) {
        GM_setValue(key, {...request, error:true});
        note.textContent = 'Matching: не удалось уверенно прочитать теги. Посмотрите тег VIP и выберите Yes / No в окне MovePay вручную.';
        clearInterval(timer); setTimeout(() => note.remove(), 30000);
      }
    }, 1000);
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = {money, amount, dateValue, description, filterURL, cleanLabel, profileURL, vipFromTags, sameBoProfile, readBoTags}; return; }
  if (location.hostname === 'tasks.deltasystem.tech') startJira();
  else if (location.hostname === 'backoffice.kent.casino' || Object.values(BO_HOSTS).some(host => location.hostname === host + '.boadmin.org')) startBoVip();
  else { sync(); setInterval(sync, 700); }
})();


// Dashboard Calculator: read-only module for the existing withdrawal widget.
(() => {
'use strict';
const PATH='/frontoffice/matching/withdrawals', HOST='matching-withdrawals-helper', SIZE=100, MIN=60000;
const norm=x=>String(x??'').replace(/\s+/g,' ').trim();
const txt=x=>norm(x?.innerText??x?.textContent);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const active=()=>location.pathname.replace(/\/$/,'')===PATH;
const status=x=>{x=norm(x).toLowerCase().replace(/_/g,' ');return x==='open'?'open':/^(partly paid|partially paid|partially covered)$/.test(x)?'partial':null;};
function money(x,c='RUB'){
 const m=norm(x).match(/^(\d[\d., ]*)\s*([A-Z]{3}|₽|€|\$)?$/i);if(!m)return null;
 let n=m[1].trim(), d=n.match(/[.,](\d{1,2})$/);if(d)n=n.slice(0,d.index);
 if(!/^(?:\d+|\d{1,3}(?:[., ]\d{3})+)$/.test(n))return null;
 const v=Number(n.replace(/\D/g,''))*100+Number((d?.[1]||'').padEnd(2,'0'));
 return Number.isSafeInteger(v)?{v,c:({'₽':'RUB','€':'EUR','$':'USD'})[m[2]]||m[2]?.toUpperCase()||c}:null;
}
function stamp(cell,now,deadline){
 const val=txt(cell), attrs=[cell,...cell.querySelectorAll('[title],[aria-label],[datetime],time')];
 for(const s of [...attrs.flatMap(e=>['datetime','title','aria-label'].map(a=>norm(e.getAttribute(a)))),val]){
   const m=s.match(/\b(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d(?::\d\d(?:\.\d+)?)?)(Z|[+-]\d\d:?\d\d|\s+UTC)?\b/i);
   if(m){const t=Date.parse(m[1]+'T'+m[2]+(m[3]?.trim().toUpperCase()==='UTC'?'Z':m[3]||''));if(Number.isFinite(t))return t;}
 }
 if(deadline){
   if(/^(expired|overdue)$/i.test(val))return now;
   const m=val.match(/^(\d\d):([0-5]\d)(?::([0-5]\d))?$/);
   if(m&&+m[1]<24){const d=new Date(now);d.setHours(+m[1],+m[2],+(m[3]||0),0);const delta=d-now;if(delta < -12*60*MIN)d.setDate(d.getDate()+1);if(delta > 12*60*MIN)d.setDate(d.getDate()-1);return +d;}
 }else{
   if(/^(just )?now$/i.test(val))return now;
   if(/ago$/i.test(val)){let n=0,found=false;for(const m of val.matchAll(/(\d+)\s*(days?|hours?|minutes?|seconds?)/gi)){n+=+m[1]*({d:1440,h:60,m:1,s:1/60})[m[2][0].toLowerCase()];found=true;}if(found)return now-n*MIN;}
 }
 return null;
}
function parse(doc,page,url){
 const names=['withdrawal','brand','amount','paid by parts','status','deadline','created'];
 let table,head;
 for(const t of doc.querySelectorAll('table')){const h=[...t.querySelectorAll('thead th')].map(x=>txt(x).toLowerCase());if(names.every(k=>h.includes(k))){table=t;head=h;break;}}
 if(!table)return null;
 const m=doc.body.innerText.match(/(?:^|\n)\s*([\d,]+)\s*[-–—]\s*([\d,]+)\s+of\s+([\d,]+)\s*(?=\n|$)/i);
 if(!m)return null;
 const [a,b,n]=m.slice(1).map(x=>+x.replace(/,/g,''));const rows=[...table.querySelectorAll('tbody tr')];
 if(!n&&!a&&!b&&!rows.some(x=>x.querySelector('a[href]')))return {n,rows:[]};
 if(a!==(page-1)*SIZE+1||b!==Math.min(n,page*SIZE)||rows.length!==b-a+1)return null;
 const out=[],now=Date.now();
 for(const tr of rows){
   const c=k=>tr.cells[head.indexOf(k)];const link=c('withdrawal')?.querySelector('a[href]');const s=status(txt(c('status')));if(!link||!s)return null;
   const u=new URL(link.getAttribute('href'),url);if(u.origin!==url.origin||!u.pathname.startsWith(PATH+'/'))return null;
   const gross=money(txt(c('amount'))), paid=gross&&money(txt(c('paid by parts')),gross.c);
   const net=s==='open'?gross:gross&&paid&&gross.c===paid.c&&paid.v<=gross.v?{v:gross.v-paid.v,c:gross.c}:null;
   out.push({id:u.pathname,s,brand:txt(c('brand')).toLowerCase()||'unknown',gross:txt(c('amount')),paid:txt(c('paid by parts')),net,end:stamp(c('deadline'),now,true),created:stamp(c('created'),now,false)});
 }
 return {n,rows:out};
}
async function scan(signal,report){
 const f=document.createElement('iframe');f.title='Read-only withdrawals';f.tabIndex=-1;f.setAttribute('aria-hidden','true');f.setAttribute('sandbox','allow-scripts allow-same-origin');
 f.style.cssText='position:fixed;left:-12000px;top:0;width:1700px;height:900px;pointer-events:none';document.body.append(f);
 try{
   let total;const rows=new Map();
   for(let p=1;total===undefined||(p-1)*SIZE<total;p++){
     signal.throwIfAborted();const u=new URL(PATH,location.origin);
     u.search=new URLSearchParams({page:p,size:SIZE,sort:'createdAt',order:'desc',status:'OPEN,PARTIALLY_COVERED'});
     const old=f.contentDocument;f.src=u.href;report('Reading page '+p+(total?' of '+Math.ceil(total/SIZE):'')+'…');
     let result,key='',stable=0;
     for(let i=0;i<60;i++){
       await pause(250);signal.throwIfAborted();let doc,actual;
       try{doc=f.contentDocument;actual=new URL(f.contentWindow.location.href);}catch{continue;}
       if(!doc?.body||doc===old||actual.origin!==u.origin||actual.pathname!==u.pathname||![...u.searchParams].every(([k,v])=>actual.searchParams.get(k)===v))continue;
       const x=parse(doc,p,u);const k=x?JSON.stringify([x.n,x.rows.map(r=>[r.id,r.s,r.brand,r.gross,r.paid])]):'';
       stable=k&&k===key?stable+1:0;key=k;if(stable>=2){result=x;break;}
     }
     if(!result)throw Error('Could not verify MovePay page '+p+'. No partial totals shown.');
     total??=result.n;
     if(total>10000)throw Error('Queue exceeds 10,000 rows. No partial totals shown.');
     if(total!==result.n||result.rows.some(r=>rows.has(r.id)))throw Error('The queue changed during the scan. Try Refresh.');
     for(const r of result.rows)rows.set(r.id,r);
   }
   if(rows.size!==total)throw Error('The scanned count did not match the list. Try Refresh.');
   return [...rows.values()];
 }finally{f.remove();}
}
const nfmt=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const bucket=()=>({count:0,open:0,partial:0,missing:0,sum:new Map()});
function add(g,r){g.count++;g[r.s]++;if(r.net)g.sum.set(r.net.c,(g.sum.get(r.net.c)||0)+r.net.v);else g.missing++;}
const moneyText=g=>g.sum.size?[...g.sum].sort().map(([c,n])=>nfmt.format(n/100)+' '+c).join(' + ')+(g.missing?' + unknown':''):g.missing?'Unknown':'0';
const make=(tag,value,kind)=>{const e=document.createElement(tag);if(value!==undefined)e.textContent=value;if(kind)e.className=kind;return e;};
const shell=make('div');shell.id='moon-helper-dashboard-calculator-app';const root=shell.attachShadow({mode:'open'}), dialog=make('dialog');
root.append(make('style','dialog{color-scheme:dark;font:14px system-ui;color:#edf4ff;background:#121827;border:1px solid #445478;border-radius:19px;width:min(800px,calc(100vw - 35px));max-height:88vh;padding:0;overflow:auto;box-shadow:0 25px 100px #0009}dialog::backdrop{background:#080d1bb9;backdrop-filter:blur(3px)}header{padding:22px;background:linear-gradient(130deg,#25395e,#261e46);border-bottom:1px solid #405074}small,p{color:#b3c4e6}small{font-weight:750;letter-spacing:.14em}h2,h3,p{margin:0}h2{font-size:27px;margin:4px 0 8px}main{padding:18px 22px}.actions{display:flex;gap:8px;margin-top:12px}button{font:inherit;padding:6px 11px;border:1px solid #6687b1;border-radius:8px;background:#3f568e;color:white;cursor:pointer}button:disabled{opacity:.55}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:14px 0}.card,section{border-radius:12px;padding:10px 12px;background:#1b2841;border:1px solid #374b6c}.card strong{display:block;font-size:23px;color:#c7e9ff}.card span{color:#c7d4eb}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(255px,1fr));gap:9px}section{margin:8px 0;overflow:auto}table{width:100%;border-collapse:collapse;margin-top:6px;font-variant-numeric:tabular-nums}td,th{padding:5px;border-bottom:1px solid #344463;text-align:right}td:first-child,th:first-child{text-align:left}th{font-size:11px;color:#adbfdf}.foot{font-size:12px;margin-top:9px}.warn{color:#ffd395}'),dialog);
const hero=make('header'), actions=make('div',undefined,'actions'), refresh=make('button','Refresh scan'), close=make('button','Close');
actions.append(refresh,close);hero.append(make('small','MOON / MATCHING WITHDRAWALS'),make('h2','Dashboard Calculator'),make('p','Open and partly paid · Read-only snapshot'),actions);
const main=make('main'), message=make('p'), result=make('div');message.setAttribute('role','status');main.append(message,result);dialog.append(hero,main);
function panel(title,headers,rows){const p=make('section'),t=make('table'),h=make('tr');headers.forEach(s=>h.append(make('th',s)));t.append(h);for(const row of rows){const tr=make('tr');row.forEach(x=>tr.append(make('td',x)));t.append(tr);}p.append(make('h3',title),t);return p;}
function render(rows){
 const now=Date.now(),all=bucket(),open=bucket(),partial=bucket(),brands=new Map();
 const deadlines=['Expired or due now','0–15 min','>15–30 min','>30–60 min','>60–120 min','More than 2 hours','Unknown deadline'];
 const ages=['0–30 min','>30–60 min','>60–120 min','More than 2 hours old','Unknown creation time'];
 const time=deadlines.map(bucket),age=ages.map(bucket);
 for(const r of rows){
   add(all,r);add(r.s==='open'?open:partial,r);if(!brands.has(r.brand))brands.set(r.brand,bucket());add(brands.get(r.brand),r);
   const d=(r.end-now)/MIN,a=(now-r.created)/MIN;
   add(time[r.end===null?6:d<=0?0:d<=15?1:d<=30?2:d<=60?3:d<=120?4:5],r);
   add(age[r.created===null||a< -1?4:a<=30?0:a<=60?1:a<=120?2:3],r);
 }
 const cards=make('div',undefined,'cards');
 for(const [name,g] of [['Total outstanding',all],['Open',open],['Partly paid',partial],['More than 2 hours left',time[5]]]){const c=make('div',undefined,'card');c.append(make('span',name),make('strong',nfmt.format(g.count)),make('span',moneyText(g)));cards.append(c);}
 const tableRows=(names,groups)=>names.map((n,i)=>[n,groups[i].count,moneyText(groups[i])]);
 const grid=make('div',undefined,'grid');grid.append(panel('Time left until deadline',['Window','Count','Outstanding'],tableRows(deadlines,time)),panel('Time since creation',['Window','Count','Outstanding'],tableRows(ages,age)));
 const brandRows=[...brands].sort((a,b)=>b[1].count-a[1].count||a[0].localeCompare(b[0])).map(([name,g])=>[name,g.count,g.open,g.partial,moneyText(g)]);
 result.append(cards,grid,panel('By brand',['Brand','Total','Open','Partly paid','Outstanding'],brandRows));
 if(all.missing)result.append(make('p',all.missing+' unreadable or inconsistent amount(s) are counted but excluded from money totals.','foot warn'));
 result.append(make('p','All brands and creation dates. Partly paid = Amount minus Paid by parts. Zero amounts are included. No data is exported or written.','foot'));
 message.textContent='Snapshot at '+new Date(now).toLocaleTimeString()+' · '+rows.length+' withdrawals';
}
let run;
async function load(){
 if(run)return;const ctl=new AbortController();run=ctl;result.replaceChildren();message.className='';refresh.disabled=true;
 try{const rows=await scan(ctl.signal,s=>message.textContent=s);if(!ctl.signal.aborted)render(rows);}
 catch(e){if(!ctl.signal.aborted){message.className='warn';message.textContent=e.message;}}
 finally{if(run===ctl){run=null;refresh.disabled=false;}}
}
function open(){if(!active())return;sync();if(!dialog.open){dialog.showModal();load();}}
refresh.onclick=load;close.onclick=()=>dialog.close();dialog.addEventListener('close',()=>{if(!dialog.open)run?.abort();});
const launch=make('button','Dashboard Calculator');
launch.type='button';launch.setAttribute('aria-haspopup','dialog');launch.onclick=open;
launch.style.cssText='background:#5948a0;color:#fff;border:1px solid #a490f2;border-radius:7px;padding:5px 9px;cursor:pointer';
function sync(){
 if(!active()){if(dialog.open)dialog.close();run?.abort();launch.remove();shell.remove();return;}
 const target=document.getElementById(HOST)?.shadowRoot?.querySelector('.body');
 if(!target){if(dialog.open)dialog.close();run?.abort();launch.remove();shell.remove();return;}
 if(!shell.isConnected)document.body.append(shell);
 const tools=target.querySelector('.withdrawal-tools-row');
 if(tools && launch.parentElement!==tools)tools.append(launch);
}
sync();setInterval(sync,500);
})();
// End integrated Dashboard Calculator.
