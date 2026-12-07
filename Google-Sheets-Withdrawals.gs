// Deploy separately from the matching review receiver. This receiver is pinned to the test tab.
const WITHDRAWAL_BOOK = 'YOUR_SPREADSHEET_ID';
const WITHDRAWAL_BLOCK_COLUMN = 11; // K on Джиры Тест
const WITHDRAWAL_TAB = 'Джиры Тест';
const WITHDRAWAL_GID = -1; // Set this to the gid in the destination tab URL.
const WITHDRAWAL_LINK = 'https://pub.prod.movepay.online/frontoffice/matching/withdrawals/';
const WITHDRAWAL_HEADERS = ['вывод', 'статус', 'проект', 'айди из фундиста', 'жира', 'зачислено?', 'общая сумма', 'выплаченная сумма'];
const WITHDRAWAL_ID = /^(?:\d{1,30}|CSC-\d{1,30}-\d{1,30})$/;
const CLOSED_WITH_BALANCE = 'Closed with balance';
const STATUS_NAMES = {'partly paid': 'Partly paid', 'closed with balance': CLOSED_WITH_BALANCE};

function withdrawalStatus_(value) {
  return String(value ?? '').trim().toLowerCase().replace(/_/g, ' ');
}
const BRAND_NAMES = {cc:'Cat', cat:'Cat', daddy:'Daddy', gama:'Gama', mers:'Mers', r7:'R7', kent:'Kent', kometa:'Kometa', arkada:'Arkada'};

function setup() {
  withdrawalBlocklist_(withdrawalSheet_().sheet);
  if (!PropertiesService.getScriptProperties().getProperty('MATCHING_SECRET')) {
    throw new Error('Добавьте существующий ключ MATCHING_SECRET в свойства этого проекта.');
  }
}

function withdrawalSheet_() {
  if (WITHDRAWAL_BOOK === 'YOUR_SPREADSHEET_ID' || !Number.isInteger(WITHDRAWAL_GID) || WITHDRAWAL_GID < 0) {
    throw new Error('Set WITHDRAWAL_BOOK and WITHDRAWAL_GID in the withdrawal receiver.');
  }
  const sheet = SpreadsheetApp.openById(WITHDRAWAL_BOOK).getSheets().find(tab => tab.getSheetId() === WITHDRAWAL_GID);
  if (!sheet || sheet.getName() !== WITHDRAWAL_TAB) throw new Error('По указанному gid не найдена вкладка «Джиры Тест».');
  const lastColumn = Math.min(sheet.getLastColumn(), WITHDRAWAL_BLOCK_COLUMN - 1);
  if (lastColumn === 0) {
    throw new Error('Вкладка «Джиры Тест» пуста. Добавьте заголовки в A1:G1: Вывод | Статус | Проект | Айди из фундиста | Общая сумма | Выплаченная сумма | Жира');
  }
  const headers = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0].map(s => s.trim().toLowerCase());
  const columns = WITHDRAWAL_HEADERS.map(name => {
    const index = headers.indexOf(name);
    if (index < 0 && name === 'зачислено?') return -1;
    if (index < 0 || index !== headers.lastIndexOf(name)) throw new Error('Проверьте заголовок: ' + name);
    return index;
  });
  if (columns[0] !== 0 || columns.includes(WITHDRAWAL_BLOCK_COLUMN - 1)) {
    throw new Error('Ожидается «Вывод» в A и отдельный список исключений в K.');
  }
  return {sheet, columns, width:lastColumn};
}

function withdrawalToken_(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(value) && !/^(none|n\/a)$/i.test(value);
}

function withdrawalInput_(rows) {
  if (!Array.isArray(rows) || rows.length > 1000) throw new Error('За один раз можно проверить не более 1000 выводов.');
  return rows.flatMap(row => {
    if (!row || typeof row.id !== 'string' || !WITHDRAWAL_ID.test(row.id)) throw new Error('Некорректный ID вывода.');
    const normalizedStatus = withdrawalStatus_(row.status);
    // An older browser may still submit other statuses. Never create or update them.
    if (normalizedStatus && normalizedStatus !== 'closed with balance') return [];
    // An empty status is only valid for repairing an existing Closed with balance row.
    const status = normalizedStatus ? CLOSED_WITH_BALANCE : '';
    const brand = String(row.project || '').toLowerCase().trim();
    const project = Object.prototype.hasOwnProperty.call(BRAND_NAMES, brand) ? BRAND_NAMES[brand] : '';
    if (row.merchant && !withdrawalToken_(row.merchant)) throw new Error('Некорректный Merchant TX ID.');
    for (const value of [row.requested, row.paid]) {
      if (value != null && value !== '' && (typeof value !== 'string' || !/^\d{1,13}(?:\.\d{1,2})?$/.test(value))) throw new Error('Некорректная сумма вывода.');
    }
    return [{id:row.id, status, project, merchant:row.merchant || '', requested:row.requested || '', paid:row.paid || ''}];
  });
}

function indexWithdrawal_(map, key, value) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

function withdrawalAlias_(id) {
  return /^CSC-(\d+)-\d+$/.exec(id)?.[1] || id;
}

// An exact match is blocked. A shared numeric core is also held for safety.
function withdrawalBlocklist_(sheet) {
  const last = sheet.getLastRow();
  if (!last || sheet.getMaxColumns() < WITHDRAWAL_BLOCK_COLUMN) {
    throw new Error('Не найден список исключений в колонке K.');
  }
  const entries = new Set();
  const data = sheet.getRange(1, WITHDRAWAL_BLOCK_COLUMN, last, 1).getDisplayValues();
  data.forEach(([display], i) => {
    const id = String(display).trim().toUpperCase();
    if (!id) return;
    if (i === 0 && /^(?:ВЫВОД(?:Ы)?|ID|ID ВЫВОДА|ВЫВОД ID|ДЖ[ИЫ]РЫ НЕ ТРОГАТЬ!?|НЕ ТРОГАТЬ!?|ИСКЛЮЧЕНИЯ|EXCLUDED IDS?)$/.test(id)) return;
    if (!WITHDRAWAL_ID.test(id)) throw new Error('В ячейке K' + (i + 1) + ' не ID вывода. Исправьте список исключений.');
    entries.add(id);
  });
  if (!entries.size) throw new Error('Колонка K пуста. Сохранение отключено: добавьте ID исключений.');
  const entriesSorted = [...entries].sort();
  const aliases = new Set(entriesSorted.map(withdrawalAlias_));
  return { entriesSorted, match(value) {
    const id = String(value).trim().toUpperCase();
    if (!WITHDRAWAL_ID.test(id)) return '';
    return entries.has(id) ? 'ID из K' : aliases.has(withdrawalAlias_(id)) ? 'Совпадает числовая часть ID из K' : '';
  }};
}

function withdrawalCellLinks_(richText) {
  if (!richText) return [];
  const url = richText.getLinkUrl();
  return url ? [url] : richText.getRuns().map(run => run.getLinkUrl()).filter(Boolean);
}

function withdrawalHasJira_(display, formula, links) {
  const jiraUrl = /^https?:\/\/tasks\.deltasystem\.tech(?=[:/?#]|$)/i;
  if (jiraUrl.test(display) || links.some(url => jiraUrl.test(url))) return true;
  const formulaUrl = /^=\s*HYPERLINK\s*\(\s*"([^"]+)"/i.exec(formula)?.[1];
  return Boolean(formulaUrl && jiraUrl.test(formulaUrl));
}

function withdrawalPlan_(target, incoming, blocklist) {
  const {sheet, columns, width} = target;
  const last = sheet.getLastRow();
  const area = last > 1 ? sheet.getRange(2, 1, last - 1, width) : null;
  const existing = area ? area.getDisplayValues() : [];
  const formulas = area ? area.getFormulas() : [];
  const idRichText = area ? sheet.getRange(2, columns[0] + 1, last - 1, 1).getRichTextValues() : [];
  const jiraRichText = area ? sheet.getRange(2, columns[4] + 1, last - 1, 1).getRichTextValues() : [];
  const ids = new Map(), aliases = new Map(), batch = new Map();
  const markedRows = [], prefilledRows = [], allocations = [];
  const reservedJiraRows = new Set();
  let occupied = 1, lastDivider = 1;
  existing.forEach((cells, index) => {
    const values = columns.map(c => c < 0 ? '' : cells[c].trim());
    const hasFormula = columns.map(c => Boolean(formulas[index][c]));
    const row = index + 2;
    const id = values[0];
    // Treat a non-ID label in column A (e.g. a date divider) as a manual section boundary.
    if (id && !WITHDRAWAL_ID.test(id)) lastDivider = row;
    const occupiedRow = cells.some((display, c) => {
      if (c === columns[4]) return false; // G belongs to the operator and never pushes an insert down.
      if (formulas[index][c]) return true;
      if (c === columns[5]) return display !== '' && !/^FALSE$/i.test(display.trim());
      return display !== '';
    });
    const jiraFormula = formulas[index][columns[4]];
    const jiraLinks = withdrawalCellLinks_(jiraRichText[index][0]);
    const jira = withdrawalHasJira_(values[4], jiraFormula, jiraLinks);
    // Plain text in G is intentional prefill. A formula or hyperlink may already reference
    // a different ticket, so do not associate a new withdrawal with it.
    const reservedJira = jira || jiraFormula || jiraLinks.length || /^https?:\/\//i.test(values[4]);
    if (occupiedRow) occupied = row;
    else if (reservedJira) reservedJiraRows.add(row);
    else if (cells[columns[4]] !== '') prefilledRows.push(row);
    const blockReason = blocklist.match(id);
    if (blockReason) {
      markedRows.push({id, row, kind:'blockedExisting', reason: blockReason + '; не обрабатывать'});
      return;
    }
    if (!WITHDRAWAL_ID.test(id)) return;
    const addLink = !hasFormula[0] && withdrawalCellLinks_(idRichText[index][0]).length === 0;
    indexWithdrawal_(ids, id, {row, values, hasFormula, jira, addLink});
    indexWithdrawal_(aliases, withdrawalAlias_(id), id);
  });
  // Fill G-only reservations in the current section, including any gaps left by the old receiver.
  // Otherwise append after the last actual data row, without changing legacy gaps in older sections.
  const reusable = prefilledRows.filter(row => row > lastDivider && row <= occupied);
  let reuseIndex = 0;
  function allocateRow() {
    let row;
    if (reuseIndex < reusable.length) row = reusable[reuseIndex++];
    else {
      do { row = ++occupied; } while (reservedJiraRows.has(row));
    }
    // Include the chosen row's current notes/formulas in the preview stamp. If a note is edited
    // before Save, request a fresh preview rather than pairing the ID with a different note.
    allocations.push([row, existing[row - 2] || [], formulas[row - 2] || []]);
    return row;
  }
  incoming.forEach(row => {
    indexWithdrawal_(batch, row.id, row);
    indexWithdrawal_(aliases, withdrawalAlias_(row.id), row.id);
  });
  const changes = [...markedRows];
  const repairs = [];
  for (const [id, records] of batch) {
    const blockReason = blocklist.match(id);
    if (blockReason) {
      changes.push({id, kind:'excluded', reason:blockReason + '; не записывать'});
      continue;
    }
    const hits = ids.get(id) || [];
    const src = records[0];
    if (hits.length > 1 || records.some(record => JSON.stringify(record) !== JSON.stringify(src)) ||
        new Set(aliases.get(withdrawalAlias_(id))).size > 1) {
      changes.push({id, kind:'conflict', reason:'Дубликат или неоднозначный CSC/числовой ID'});
      continue;
    }
    const hit = hits[0];
    if (!hit) {
      if (src.status !== CLOSED_WITH_BALANCE || !src.project) {
        changes.push({id, kind:'conflict', reason:'Не подтверждены статус или проект'});
        continue;
      }
      changes.push({id, row:allocateRow(), kind:'new', fields:{1:src.status, 2:src.project, ...(src.merchant ? {3:src.merchant} : {}), ...(src.requested ? {6:Number(src.requested)} : {}), ...(src.paid ? {7:Number(src.paid)} : {})}});
      continue;
    }
    const {row, values, hasFormula, jira, addLink} = hit;
    if (!src.status && withdrawalStatus_(values[1]) !== 'closed with balance') continue;
    const fields = {};
    const warnings = [];
    const candidates = jira
      ? [[3, values[3] ? '' : src.merchant]]
      : [[1,src.status],[2,src.project],[3,src.merchant]];
    for (const [column, value] of candidates) {
      const old = values[column].toLowerCase();
      if (!value || values[column] === value || (column !== 3 && old === value.toLowerCase())) continue;
      if (hasFormula[column] || (old && (column !== 1 || !Object.prototype.hasOwnProperty.call(STATUS_NAMES, old) ||
          (old === 'closed with balance' && value === 'Partly paid')))) warnings.push(WITHDRAWAL_HEADERS[column]);
      else fields[column] = value;
    }
    for (const [column, value] of [[6,src.requested], [7,src.paid]]) {
      if (!value || hasFormula[column]) continue;
      if (values[column] && Number(values[column].replace(/\s/g,'').replace(',', '.')) === Number(value)) continue;
      fields[column] = Number(value);
    }
    if (!src.requested && !src.paid && !jira && !addLink && !src.status && !src.project && !src.merchant) warnings.push('Нет подтверждённых полей');
    changes.push({id, row, kind:addLink || Object.keys(fields).length ? 'update' : warnings.length ? 'conflict' : 'same',
      fields, before:values, warnings, addLink, jira});
  }
  for (const [id, hits] of ids) {
    if (batch.has(id) || hits.length !== 1 || new Set(aliases.get(withdrawalAlias_(id))).size !== 1) continue;
    const {values, hasFormula, jira} = hits[0];
    if (withdrawalStatus_(values[1]) !== 'closed with balance') continue;
    const project = !jira && !values[2] && !hasFormula[2];
    const merchant = !values[3] && !hasFormula[3];
    const amounts = [6,7].some(column => !values[column] && !hasFormula[column]);
    if (project || merchant || amounts) repairs.push({id, project, merchant, amounts});
  }
  return {changes, repairs, allocations};
}

function withdrawalApply_({sheet, columns}, changes) {
  for (const change of changes) {
    if (!['new','update'].includes(change.kind)) continue;
    if (change.row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 100);
    if (change.kind === 'new' || change.addLink) {
      const link = SpreadsheetApp.newRichTextValue().setText(change.id).setLinkUrl(WITHDRAWAL_LINK + encodeURIComponent(change.id)).build();
      sheet.getRange(change.row, columns[0] + 1).setNumberFormat('@').setRichTextValue(link);
    }
    if (change.kind === 'new' && columns[5] >= 0) {
      const credited = sheet.getRange(change.row, columns[5] + 1);
      if (credited.isBlank() && !credited.getDataValidation()) credited.insertCheckboxes();
    }
    for (const [column, value] of Object.entries(change.fields)) {
      const cell = sheet.getRange(change.row, columns[column] + 1);
      if (Number(column) === 3) cell.setNumberFormat('@');
      cell.setValue(value);
    }
  }
  const marked = changes.filter(c => c.kind === 'blockedExisting').map(c => 'A' + c.row);
  if (marked.length) sheet.getRangeList(marked).setBackground('#f4cccc');
  SpreadsheetApp.flush();
}

function withdrawalJson_(result) {
  return ContentService.createTextOutput(JSON.stringify({workflow:'withdrawals-test', ...result})).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return withdrawalJson_({ok:true, version:4, exclusionColumn:'K', jiraPrefillRows:true});
}

function doPost(e) {
  let lock;
  try {
    const body = e?.postData?.contents;
    if (!body || body.length > 250000) throw new Error('Некорректный запрос.');
    const request = JSON.parse(body);
    if (request?.workflow !== 'withdrawals-test') throw new Error('Этот адрес предназначен для виджета выводов.');
    const secret = PropertiesService.getScriptProperties().getProperty('MATCHING_SECRET');
    if (!secret || request.secret !== secret) throw new Error('Неверный ключ «Джиры Тест».');
    if (!['preview','save'].includes(request.action)) throw new Error('Неизвестная операция.');
    if (request.exclusionColumn !== 'K') throw new Error('Обновите виджет до версии с колонкой K.');
    const rows = withdrawalInput_(request.rows);
    lock = LockService.getScriptLock();
    if (!lock.tryLock(10000)) throw new Error('Таблица занята. Повторите запрос.');
    const target = withdrawalSheet_();
    const blocklist = withdrawalBlocklist_(target.sheet);
    const plan = withdrawalPlan_(target, rows, blocklist);
    const stamp = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
      JSON.stringify([target.columns, blocklist.entriesSorted, plan.changes, plan.allocations]), Utilities.Charset.UTF_8));
    if (request.action === 'save') {
      if (request.stamp !== stamp) throw new Error('Таблица изменилась. Сначала обновите предпросмотр.');
      withdrawalApply_(target, plan.changes);
    }
    return withdrawalJson_({ok:true, amountColumns:true, exclusionColumn:'K', exclusionCount:blocklist.entriesSorted.length, tab:WITHDRAWAL_TAB, gid:WITHDRAWAL_GID, stamp, jiraPrefillRows:true, changes:plan.changes, repairs:plan.repairs});
  } catch (error) {
    return withdrawalJson_({ok:false, error:String(error.message || error).slice(0, 240)});
  } finally {
    if (lock?.hasLock()) lock.releaseLock();
  }
}
