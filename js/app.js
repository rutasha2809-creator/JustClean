import { readChatFile, duplicateStatus } from './chat-import.js';
import { readStatement } from './statement.js';
import { accountBinding, reviewStatement } from './statement-review.js';
import { createApi } from './api.js?v=usn20261229';
import { rowsFromScreen, downloadXlsx } from './xls.js';
import { monthList, expandPlanned, isAdjustment, signed, ddsReport, opuReport, profitability, payCalendar, balanceAt, checks, internalImbalance, monthLabel, ym, r2, opuGroup, usnReservePeriod, usnReserves } from './calc.js?v=usn20261229';

const recoveryLink = new URLSearchParams(location.search).get('recovery') === '1';
const recoveryError = new URLSearchParams(location.hash.slice(1)).get('error');
const api = window.__API__ || createApi();
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => (n == null ? '' : n === 0 ? '-' : Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 2 }));
const fmtDate = d => (d ? d.split('-').reverse().join('.') : '');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const parseAmount = v => { const x = Number(String(v).replace(/\s/g, '').replace(',', '.')); return Number.isFinite(x) ? x : NaN; };

const S = {
  user: null, role: null, tab: 'ops', refTab: 'objects',
  objects: [], accounts: [], articles: [], ops: [], planned: [], members: [], branches: [], owners: [], branch: '',
  f: { month: '', basis: 'both', objects: [], account: '', article: '', q: '', limit: 200 },
  rep: { from: `${new Date().getFullYear()}-01`, to: ym(todayStr()), object: '', mode: 'months' },
  prof: { from: `${new Date().getFullYear()}-01`, to: ym(todayStr()) },
  cal: calDefaults(),
  cons: { from: `${new Date().getFullYear()}-01`, to: ym(todayStr()) },
};
const isOwner = () => S.role === 'owner';
const isEditor = () => S.role === 'editor';
const byId = (list, id) => list.find(x => x.id === id);

/* ---------- служебное: уведомления, окна ---------- */
let toastTimer;
function toast(msg, err = false) {
  const t = $('#toast'); t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.className = ''), err ? 6000 : 2800);
}
function closeModal() { $('#modal-root').innerHTML = ''; }
function openModal(html) {
  $('#modal-root').innerHTML = `<div class="overlay"><div class="modal">${html}</div></div>`;
  return $('#modal-root .modal');
}
function confirmDialog(text, okLabel = 'Удалить') {
  return new Promise(res => {
    const m = openModal(`<h3>${esc(text)}</h3><div class="actions"><button class="btn" data-no>Отмена</button><button class="btn primary danger-fill" data-ok style="background:var(--red);border-color:var(--red)">${esc(okLabel)}</button></div>`);
    m.querySelector('[data-no]').onclick = () => { closeModal(); res(false); };
    m.querySelector('[data-ok]').onclick = () => { closeModal(); res(true); };
  });
}
let busy = false;
async function run(fn, okMsg) {
  if (busy) return false;                       // защита от двойного нажатия
  busy = true;
  document.querySelectorAll('.modal button').forEach(b => (b.disabled = true));
  try { await fn(); await reload(); render(); if (okMsg) toast(okMsg); return true; }
  catch (e) { toast('Не сохранено: ' + e.message, true); return false; }
  finally { busy = false; document.querySelectorAll('.modal button').forEach(b => (b.disabled = false)); }
}

/* ---------- загрузка ---------- */
async function reload() {
  if (isOwner()) {
    const [{ objects, articles, ops, branches, owners, cash }, taxReserves] = await Promise.all([api.ownerReports(), api.ownerTaxReserves()]);
    Object.assign(S, { objects, articles, ops, branches, owners, cash, taxReserves, accounts: [], planned: [], members: [] });
    if (!byId(branches, +S.branch)) S.branch = '';
    return;
  }
  const [objects, accounts, articles, ops, planned, branches, owners] = await Promise.all(['objects', 'accounts', 'articles', 'ops', 'planned', 'branches', 'owners'].map(t => api.load(t)));
  Object.assign(S, { objects, accounts, articles, ops, planned, branches, owners });
  if (S.branch && !byId(S.branches, +S.branch)) S.branch = '';
  S.articles.sort((a, b) => a.sort - b.sort || a.id - b.id);
  if (isEditor()) {
    S.members = await api.loadMembers();
    if (!S.ownerReady) S.ownerReady = await api.ownerReady?.();
  }
}
const activeArts = () => S.articles.filter(a => a.active);
const artName = id => byId(S.articles, id)?.name || '?';
const brName = id => byId(S.branches, id)?.name || '?';
const isMainBranchSelected = () => brName(+S.branch) === 'Основной';
const activeBranches = () => S.branches.filter(b => b.active);
const multi = () => !S.branch && activeBranches().length > 1;
const sfx = o => (o && multi() ? ` · ${brName(o.branch_id)}` : '');
const inBr = x => !S.branch || String(x.branch_id) === S.branch;
const sObjects = () => S.objects.filter(inBr), sAccounts = () => S.accounts.filter(inBr), sOps = () => S.ops.filter(inBr), sPlanned = () => S.planned.filter(inBr);
const labeled = list => list.map(o => ({ ...o, name: o.name + sfx(o) }));
const objName = id => { const o = byId(S.objects, id); return o ? o.name + sfx(o) : '?'; };
const accName = id => { if (!id) return ''; const a = byId(S.accounts, id); return a ? a.name + sfx(a) : '?'; };
const saveBranch = () => { try { localStorage.setItem('cl_branch', S.branch); } catch { } };

/* ---------- старт и вход ---------- */
async function boot() {
  const s = await api.session();
  if (recoveryLink) {
    if (recoveryError || !s) return renderLogin('Ссылка недействительна или срок её действия истёк. Запросите новую ссылку.');
    return renderPasswordRecovery();
  }
  if (!s) return renderLogin();
  S.user = s;
  S.role = await api.register();
  if (!['editor','viewer','owner'].includes(S.role)) return renderPending();
  S.tab = isOwner() ? 'own' : 'ops';
  S.refTab = 'objects';
  S.members = [];
  if (isOwner()) includeMtsensk = false;
  try { S.branch = localStorage.getItem('cl_branch') || ''; } catch { }
  try { await reload(); } catch (e) { $('#app').innerHTML = `<main><div class="card">Не удалось загрузить данные: ${esc(e.message)}</div></main>`; return; }
  render();
}
function renderLogin(msg = '') {
  $('#app').innerHTML = `<div class="login"><div class="card"><h2 style="margin:0">Управленческий учёт</h2>
    <label>Email<input id="em" type="email" autocomplete="username"></label>
    <label>Пароль <input id="pw" type="password" autocomplete="current-password"> <button type="button" class="link" id="show-pw" aria-controls="pw" aria-pressed="false">Показать</button></label>
    <div id="lmsg" class="${msg ? '' : 'muted'}" style="min-height:20px">${esc(msg)}</div>
    <button class="btn primary" id="in">Войти</button><button class="btn" id="up">Зарегистрироваться</button><button class="btn" id="forgot">Забыли пароль?</button></div></div>`;
  const creds = () => [$('#em').value.trim(), $('#pw').value];
  const say = t => ($('#lmsg').textContent = t);
  $('#show-pw').onclick = () => {
    const visible = $('#pw').type === 'password';
    $('#pw').type = visible ? 'text' : 'password';
    $('#show-pw').textContent = visible ? 'Скрыть' : 'Показать';
    $('#show-pw').setAttribute('aria-pressed', String(visible));
  };
  $('#in').onclick = async () => { const [e, p] = creds(); if (!e || !p) return say('Введите email и пароль'); try { await api.signIn(e, p); await boot(); } catch (x) { say('Не удалось войти: ' + x.message); } };
  $('#up').onclick = async () => { const [e, p] = creds(); if (!e || p.length < 6) return say('Введите email и пароль не короче 6 символов'); try { const r = await api.signUp(e, p); if (r.needsConfirm) say('Проверьте почту и подтвердите адрес, затем войдите'); else await boot(); } catch (x) { say('Не удалось зарегистрироваться: ' + x.message); } };
  $('#forgot').onclick = async () => { const [email] = creds(); if (!email) return say('Введите email вашей учётной записи'); try { await api.resetPassword(email); say('Если учётная запись существует, на почту отправлено письмо для восстановления пароля.'); } catch (x) { say('Не удалось отправить письмо: ' + x.message); } };
  $('#pw').onkeydown = e => { if (e.key === 'Enter') $('#in').click(); };
}
function renderPasswordRecovery() {
  $('#app').innerHTML = `<div class="login"><div class="card"><h2>Новый пароль</h2><label>Новый пароль<input id="new-pw" type="password" autocomplete="new-password"></label><label>Повторите пароль<input id="confirm-pw" type="password" autocomplete="new-password"></label><div id="lmsg" role="status"></div><button class="btn primary" id="save-pw">Сохранить пароль</button></div></div>`;
  $('#save-pw').onclick = async () => {
    const password = $('#new-pw').value;
    const say = message => { $('#lmsg').textContent = message; };
    if (password.length < 6) return say('Пароль должен содержать не менее 6 символов');
    if (password !== $('#confirm-pw').value) return say('Пароли не совпадают');
    $('#save-pw').disabled = true;
    try { await api.changePassword(password); history.replaceState(null, '', location.pathname); location.reload(); }
    catch (error) { say('Не удалось изменить пароль: ' + error.message); $('#save-pw').disabled = false; }
  };
}
function renderPending() {
  $('#app').innerHTML = `<div class="login"><div class="card"><h3 style="margin:0">Доступ ещё не выдан</h3><div class="muted">${esc(S.user.email)}</div><button class="btn" id="out">Выйти</button></div></div>`;
  $('#out').onclick = async () => { await api.signOut(); renderLogin(); };
}

/* ---------- каркас ---------- */
const TABS = [['ops', 'Операции'], ['dds', 'ДДС'], ['opu', 'ОПУ'], ['prof', 'Рентабельность'], ['own', 'Собственники'], ['cons', 'Свод по филиалам'], ['cal', 'Платёжный календарь'], ['ref', 'Справочники']];
function render() {
  const tabs = isOwner() ? TABS.filter(([k]) => ['own','cons','opu','prof'].includes(k)) : TABS;
  if (!tabs.some(([key]) => key === S.tab)) S.tab = isOwner() ? 'own' : 'ops';
  const view = { ops: viewOps, dds: viewDds, opu: viewOpu, prof: viewProf, own: viewOwn, cons: viewCons, cal: viewCal, ref: viewRef }[S.tab];
  $('#app').innerHTML = `<header><div class="bar"><span class="logo">Управленческий учёт</span>
    <nav>${tabs.map(([k, t]) => `<button data-tab="${k}" class="${S.tab === k ? 'on' : ''}">${t}</button>`).join('')}</nav>
    <select id="branch-sel" class="branchsel" title="Филиал"><option value="">Все филиалы</option>${opt(activeBranches(), S.branch)}</select>
    <span class="who">${esc(S.user.email)} <span class="badge ${isEditor() ? '' : 'off'}">${isEditor() ? 'редактор' : isOwner() ? 'собственник' : 'просмотр'}</span><button class="link" id="out">Выйти</button></span></div></header>
    <main>${isOwner() ? '<p class="muted">' + (isMainBranchSelected() ? 'Отчёты без Мценска. ' : '') + 'По части филиалов сверка ещё идёт.</p>' : XLS_TABS[S.tab] ? '<div class="xlsbar"><button class="btn" id="xls">Выгрузить в Excel</button></div>' : ''}${view()}</main>`;
  document.querySelectorAll('nav [data-tab]').forEach(b => (b.onclick = () => { S.tab = b.dataset.tab; render(); }));
  $('#out').onclick = async () => { await api.signOut(); S.user = null; renderLogin(); };
  $('#branch-sel').onchange = changeBranch;
  $('#xls') && ($('#xls').onclick = exportXls);
  ({ ops: bindOps, dds: bindRep, opu: bindRep, prof: bindProf, own: bindOwn, cons: bindCons, cal: bindCal, ref: bindRef }[S.tab])();
}
const opt = (list, sel, label = x => x.name, empty = null) => (empty != null ? `<option value="">${esc(empty)}</option>` : '') + list.map(x => `<option value="${x.id}" ${String(x.id) === String(sel) ? 'selected' : ''}>${esc(label(x))}</option>`).join('');

/* ---------- Выгрузка в Excel ---------- */
const XLS_TABS = { ops: 'Операции', dds: 'ДДС', opu: 'ОПУ', prof: 'Рентабельность', own: 'Собственники', cons: 'Свод по филиалам', cal: 'Платёжный календарь' };
const perLabel = (f, t) => `${monthLabel(f)} - ${monthLabel(t < f ? f : t)}`;
function xlsMeta() {
  const name = XLS_TABS[S.tab], br = S.branch ? brName(+S.branch) : 'Все филиалы', m = [name, 'Филиал: ' + br];
  const r = S.rep;
  if (S.tab === 'dds' || S.tab === 'opu') { m.push('Период: ' + perLabel(r.from, r.to)); m.push('Разрез: ' + (r.mode === 'objects' ? 'по объектам' : 'по месяцам') + (r.mode !== 'objects' && r.object ? ', объект: ' + objName(+r.object) : '')); }
  if (S.tab === 'own') m.push('Период: ' + perLabel(S.cons.from, S.cons.to));
  if (S.tab === 'prof') m.push('Период: ' + perLabel(S.prof.from, S.prof.to));
  if (S.tab === 'cons') m.push('Период: ' + perLabel(S.cons.from, S.cons.to));
  if (S.tab === 'cal') { m.push('Период: ' + (S.cal.view === 'days' ? monthLabel(S.cal.month) + ', по дням' : perLabel(S.cal.from, S.cal.to) + ', по месяцам') + (S.cal.object ? ', объект: ' + objName(+S.cal.object) : '')); m.push('Прошедшие даты по факту, будущие по плану; сегодня ' + fmtDate(todayStr())); }
  if (S.tab === 'ops') {
    const f = S.f, parts = [];
    if (f.month) parts.push((f.basis === 'paid' ? 'дата оплаты ' : f.basis === 'period' ? 'период ОПУ ' : 'оплата или ОПУ ') + monthLabel(f.month));
    if (f.objects?.length) parts.push('объекты: ' + f.objects.map(objName).join(', '));
    if (f.account) parts.push('счёт ' + accName(+f.account)); if (f.article) parts.push('статья ' + artName(+f.article)); if (f.q.trim()) parts.push('поиск «' + f.q.trim() + '»');
    m.push('Отбор: ' + (parts.join(', ') || 'все операции'));
  }
  m.push('Выгружено ' + fmtDate(todayStr()));
  return m;
}
// Keep payment details in labelled lines of the existing text field for older clients.
function paymentDetails(text) {
  const match = /^(?:(.*?)\r?\n)?Документ-основание: ([^\r\n]*)\r?\nНазначение платежа: ([\s\S]*)$/s.exec(text || '');
  return match ? { note: match[1] || '', doc: match[2], purpose: match[3] } : { note: text || '', doc: '', purpose: '' };
}
function paymentText(note, doc, purpose) {
  if (!doc && !purpose) return note || null;
  return (note ? note + '\n' : '') + 'Документ-основание: ' + doc + '\nНазначение платежа: ' + purpose;
}
function bankDocument(purpose) {
  return Array.from(purpose.matchAll(/(УПД|сч[её]т(?:у|а)?(?: на оплату)?|договор[ау]?|акт[ау]?)\s*(?:№|N)\s*([^\s,;]+)(?:\s+от\s+(\d{2}\.\d{2}\.\d{4}))?/gi),
    ([, type, number, date]) => (/^сч/i.test(type) ? 'Счёт' : /^дог/i.test(type) ? 'Договор' : /^акт/i.test(type) ? 'Акт' : 'УПД') + ' №' + number + (date ? ' от ' + date : '')).join('; ');
}
function opsRows(records=filteredOps()) {
  const head = ['Дата оплаты', 'Период', 'Филиал', 'Счёт', 'Статья', 'Объект', 'Контрагент', 'Назначение платежа', 'Документ-основание', 'Комментарий', 'Сумма', 'ID операции', 'Группа ОПУ'];
  const toDate = d => (d ? new Date(d + 'T00:00:00') : '');
  return [head, ...records.map(o => {
    const a = byId(S.articles, o.article_id), b = byId(S.objects, o.object_id);
    const details = paymentDetails(o.comment);
    return [o.op_date ? toDate(o.op_date) : 'начисление', o.period ? monthLabel(ym(o.period)) : '', brName(o.branch_id), (byId(S.accounts, o.account_id)?.name || ''), a?.name || '?', b ? b.name : '?', o.counterparty || '', details.purpose, details.doc, details.note, { v: (a?.kind === 'income' ? 1 : -1) * Number(o.amount), z: '#,##0.00;-#,##0.00;"-"' }, { v: Number(o.id), z: '0' }, a?.opu_group || 'Вне ОПУ'];
  })];
}
let xlsBusy = false;
async function exportXls() {
  if (isOwner() || xlsBusy) return; xlsBusy = true;
  const btn = $('#xls'); btn.disabled = true; btn.textContent = 'Готовлю файл...';
  try {
    const meta = xlsMeta(), name = XLS_TABS[S.tab];
    const rows = S.tab === 'ops' ? opsRows() : rowsFromScreen($('main'));
    const br = S.branch ? '_' + brName(+S.branch) : '';
    await downloadXlsx(`${name}${br}_${todayStr()}.xlsx`, name, meta, rows);
    toast('Файл Excel скачан');
  } catch (e) { toast('Не выгружено: ' + e.message, true); }
  finally { xlsBusy = false; const b = $('#xls'); if (b) { b.disabled = false; b.textContent = 'Выгрузить в Excel'; } }
}

/* ---------- Операции ---------- */
function filteredOps() {
  const f = S.f, q = f.q.trim().toLowerCase();
  return sOps().filter(o => {
    if (f.month && !((f.basis !== 'period' && ym(o.op_date) === f.month) || (f.basis !== 'paid' && ym(o.period) === f.month))) return false;
    if (f.objects?.length && !f.objects.includes(o.object_id)) return false;
    if (f.account && String(o.account_id) !== f.account) return false;
    if (f.article && String(o.article_id) !== f.article) return false;
    if (q && !`${o.counterparty || ''} ${o.comment || ''}`.toLowerCase().includes(q)) return false;
    return true;
  }).sort((a, b) => (b.op_date || b.period).localeCompare(a.op_date || a.period) || b.id - a.id);
}
function viewOps() {
  const list = filteredOps(), months = [...new Set(sOps().flatMap(o => [ym(o.op_date), ym(o.period)]).filter(Boolean))].sort().reverse();
  const issues = checks(sOps(), S.articles), imb = internalImbalance(sOps(), S.articles);
  let inc = 0, exp = 0;
  list.forEach(o => { const a = byId(S.articles, o.article_id); if (!o.op_date || a.dds_section === 'internal') return; a.kind === 'income' ? (inc += Number(o.amount)) : (exp += Number(o.amount)); });
  return `<div class="card"><div class="toolbar">
    <label>Месяц<select id="f-month"><option value="">Все</option>${months.map(m => `<option value="${m}" ${S.f.month === m ? 'selected' : ''}>${monthLabel(m)}</option>`).join('')}</select></label>
    <label>Отбор месяца<select id="f-basis">${[['both','Оплата или ОПУ'],['paid','Дата оплаты'],['period','Период ОПУ']].map(([key,title]) => `<option value="${key}" ${key === S.f.basis ? 'selected' : ''}>${title}</option>`).join('')}</select></label>
    <label>Объекты<button class="btn" id="f-object" type="button" aria-haspopup="dialog" style="max-width:290px;white-space:normal">${esc(S.f.objects.map(objName).join(', ') || 'Все объекты')} ▾</button></label>
    <label>Счёт<select id="f-account">${opt(sAccounts(), S.f.account, o => o.name + sfx(o), 'Все')}</select></label>
    <label>Статья<select id="f-article">${opt(S.articles, S.f.article, undefined, 'Все')}</select></label>
    <label>Поиск<input id="f-q" value="${esc(S.f.q)}" placeholder="контрагент, документ, текст"></label>
    <span class="spacer"></span>${isEditor() ? '<button class="btn" id="bank-import">Загрузить выписку</button><button class="btn" id="chat-import">Импорт чата / скриншота</button><button class="btn" id="crm-export">Экспорт в CRM</button><button class="btn primary" id="add-op">Добавить операцию</button>' : ''}</div>
    <div class="summary"><span>Записей: <b>${list.length}</b></span><span>Поступления: <b class="pos">${fmt(r2(inc))}</b></span><span>Платежи: <b class="neg">${fmt(r2(exp))}</b></span>
    ${issues.length ? `<span class="badge warn">Требуют внимания: ${issues.length}</span>` : ''}${imb !== 0 ? `<span class="badge warn">Перемещения не сходятся на ${fmt(imb)}</span>` : ''}</div>
    <div class="tablewrap"><table class="ops-grid"><thead><tr><th>Дата оплаты<br>Период ОПУ</th><th>Счёт<br>Статья</th><th>Объект</th><th>Контрагент</th><th>Назначение платежа</th><th>Документ-основание</th><th>Комментарий</th><th class="num">Сумма, ₽</th><th></th></tr></thead><tbody>
    ${list.slice(0, S.f.limit).map(o => { const a = byId(S.articles, o.article_id), details = paymentDetails(o.comment); return `<tr><td>${fmtDate(o.op_date) || '<span class="muted">начисление</span>'}<br><span class="muted">${o.period ? monthLabel(ym(o.period)) : '—'}</span></td><td>${esc(accName(o.account_id))}<br><span class="muted">${esc(a.name)}</span></td><td>${esc(objName(o.object_id))}</td><td>${esc(o.counterparty) || "—"}</td><td>${esc(details.purpose) || "—"}</td><td>${esc(details.doc) || "—"}</td><td>${esc(details.note) || "—"}</td><td class="num ${a.kind === 'income' ? 'pos' : 'neg'}">${a.kind === 'income' ? '' : '-'}${fmt(Number(o.amount))}</td><td>${isEditor() ? `<button class="link" data-edit="${o.id}">Изменить</button><button class="link danger" data-del="${o.id}">Удалить</button>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="9" class="muted">Операций нет</td></tr>'}
    </tbody></table></div>${list.length > S.f.limit ? '<p><button class="btn" id="more">Показать ещё</button></p>' : ''}
    ${issues.length ? `<details style="margin-top:12px"><summary>Что требует внимания (${issues.length})</summary><ul>${issues.slice(0, 50).map(i => `<li>${fmtDate(i.op.op_date) || monthLabel(ym(i.op.period))}, ${esc(artName(i.op.article_id))}, ${fmt(Number(i.op.amount))}: ${esc(i.issue)} <button class="link" data-edit="${i.op.id}">Открыть</button></li>`).join('')}</ul></details>` : ''}</div>`;
}
function pickObjects() {
  const m = openModal(`<h3>Выберите один или несколько объектов</h3>
    ${sObjects().map(o => `<label style="display:block;padding:7px;cursor:pointer"><input type="checkbox" value="${o.id}" ${S.f.objects.includes(o.id) ? 'checked' : ''}> ${esc(objName(o.id))}</label>`).join('')}
    <div class="actions"><button class="btn" data-all>Все объекты</button><button class="btn" data-cancel>Отмена</button><button class="btn primary" data-apply>Применить</button></div>`);
  const apply = ids => {
    S.f.objects = ids;
    S.f.limit = 200;
    closeModal();
    render();
    $('#f-object').focus();
  };
  m.querySelector('[data-all]').onclick = () => apply([]);
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-apply]').onclick = () => apply(Array.from(m.querySelectorAll('input:checked'), el => Number(el.value)));
}
function bindOps() {
  if ($('#crm-export')) $('#crm-export').onclick = openCrmExport;
  if ($('#chat-import')) $('#chat-import').onclick = openChatImport;
  if ($('#bank-import')) $('#bank-import').onclick = openBankImport;
  const set = (id, k) => { const el = $(id); el.onchange = el.oninput = () => { S.f[k] = el.value; S.f.limit = 200; const pos = el.selectionStart; render(); const n = $(id); if (k === 'q') { n.focus(); try { n.setSelectionRange(pos, pos); } catch { } } }; };
  $('#f-object').onclick = pickObjects;
  set('#f-month', 'month'); set('#f-basis', 'basis'); set('#f-account', 'account'); set('#f-article', 'article'); set('#f-q', 'q');
  $('#more') && ($('#more').onclick = () => { S.f.limit += 200; render(); });
  $('#add-op') && ($('#add-op').onclick = () => openOpForm(null));
  document.querySelectorAll('[data-edit]').forEach(b => (b.onclick = () => openOpForm(byId(S.ops, +b.dataset.edit))));
  document.querySelectorAll('[data-del]').forEach(b => (b.onclick = async () => {
    const o = byId(S.ops, +b.dataset.del);
    if (await confirmDialog(`Удалить операцию: ${artName(o.article_id)}, ${fmt(Number(o.amount))}?`)) run(() => api.remove('ops', o.id), 'Операция удалена');
  }));
}

let lastPreset = {};
const refOpts = (list, brId, sel, empty) => opt(list.filter(x => String(x.branch_id) === String(brId) && (x.active || x.id === sel)), sel, undefined, empty);
const defaultBranch = (p = {}) => +(p.branch_id || S.branch || lastPreset.branch_id || activeBranches()[0]?.id || 0);
const branchField = (id, sel, disabled) => `<label class="full">Филиал<select id="${id}" ${disabled ? 'disabled' : ''}>${opt(S.branches.filter(b => b.active || b.id === sel), sel)}</select></label>`;
function openOpForm(op, preset = null, afterSave = null) {
  const p = preset || {};
  const isNew = !op;
  const brInit = op ? op.branch_id : defaultBranch(p);
  const init = op || { op_date: p.op_date ?? lastPreset.op_date ?? todayStr(), account_id: p.account_id ?? lastPreset.account_id ?? '', article_id: p.article_id ?? '', object_id: p.object_id ?? lastPreset.object_id ?? '', period: p.period ?? null, amount: p.amount ?? '', counterparty: p.counterparty ?? '', comment: p.comment ?? '' };
  let mode = op && !op.op_date ? 'accrual' : 'pay';
  let periodTouched = !!op && !!op.period;
  const details = paymentDetails(init.comment);
  const m = openModal(`<h3>${isNew ? 'Новая операция' : 'Изменить операцию'}</h3><div class="form">
    <div class="full seg"><label><input type="radio" name="mode" value="pay"> Оплата</label><label><input type="radio" name="mode" value="accrual"> Начисление без оплаты</label></div>
    ${branchField('o-br', brInit, !isNew)}
    <label data-pay>Дата оплаты<input type="date" id="o-date" value="${esc(init.op_date || '')}"></label>
    <label data-pay>Счёт<select id="o-acc">${refOpts(S.accounts, brInit, init.account_id, 'Выберите')}</select></label>
    <label class="full">Статья<select id="o-art"></select></label>
    <label>Объект<select id="o-obj">${refOpts(S.objects, brInit, init.object_id, 'Выберите')}</select></label>
    <label>Период (месяц)<input type="month" id="o-per" value="${init.period ? ym(init.period) : ''}"></label>
    <label>Сумма<input id="o-amt" inputmode="decimal" value="${init.amount === '' ? '' : String(init.amount).replace('.', ',')}"></label>
    <label>Контрагент<input id="o-cp" value="${esc(init.counterparty)}"></label>
    <label class="full">Назначение платежа<textarea id="o-purpose" rows="3">${esc(details.purpose)}</textarea></label>
    <label class="full">Документ-основание<input id="o-doc" placeholder="Счёт, договор, акт или УПД, номер и дата" value="${esc(details.doc)}"></label>
    <label class="full">Комментарий<textarea id="o-cm" rows="2">${esc(details.note)}</textarea></label>
    <div class="err" id="o-err"></div></div>
    <div class="actions"><button class="btn" data-cancel>Отмена</button>${isNew ? '<button class="btn" data-more>Сохранить и добавить ещё</button>' : ''}<button class="btn primary" data-save>Сохранить</button></div>`);
  const artSel = () => {
    const list = activeArts().filter(a => mode === 'pay' || a.opu_group); const cur = $('#o-art', m).value || init.article_id;
    const keep = list.concat(byId(S.articles, init.article_id) && !list.some(a => a.id === init.article_id) ? [byId(S.articles, init.article_id)] : []);
    $('#o-art', m).innerHTML = '<option value="">Выберите</option>' + keep.map(a => `<option value="${a.id}" ${String(a.id) === String(cur) ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  };
  const sync = () => {
    m.querySelectorAll('[data-pay]').forEach(e => e.classList.toggle('hidden', mode === 'accrual'));
    const a = byId(S.articles, +$('#o-art', m).value);
    const per = $('#o-per', m);
    if (a && !a.opu_group) { per.value = ''; per.disabled = true; } else {
      per.disabled = false;
      if (mode === 'pay' && !periodTouched && a && $('#o-date', m).value) per.value = ym($('#o-date', m).value);
    }
  };
  m.querySelectorAll('[name=mode]').forEach(r => { r.checked = r.value === mode; r.onchange = () => { mode = r.value; artSel(); sync(); }; });
  artSel(); sync();
  $('#o-br', m).onchange = () => { const b = +$('#o-br', m).value; $('#o-acc', m).innerHTML = refOpts(S.accounts, b, null, 'Выберите'); $('#o-obj', m).innerHTML = refOpts(S.objects, b, null, 'Выберите'); };
  $('#o-art', m).onchange = sync; $('#o-date', m).onchange = sync; $('#o-per', m).oninput = () => (periodTouched = true);
  m.querySelector('[data-cancel]').onclick = closeModal;
  const collect = () => {
    const err = t => { $('#o-err', m).textContent = t; return null; };
    const amount = parseAmount($('#o-amt', m).value), article_id = +$('#o-art', m).value, object_id = +$('#o-obj', m).value;
    const a = byId(S.articles, article_id);
    const date = $('#o-date', m).value, acc = +$('#o-acc', m).value, per = $('#o-per', m).value;
    if (mode === 'pay' && !date) return err('Укажите дату оплаты');
    if (mode === 'pay' && !acc) return err('Выберите счёт');
    if (!article_id) return err('Выберите статью');
    if (!object_id) return err('Выберите объект');
    if (mode === 'accrual' && !per) return err('Укажите период начисления');
    if (!(amount > 0)) return err('Введите сумму больше нуля');
    $('#o-err', m).textContent = '';
    return { branch_id: +$('#o-br', m).value, op_date: mode === 'pay' ? date : null, account_id: mode === 'pay' ? acc : null, article_id, object_id, period: a.opu_group && per ? per + '-01' : null, amount: r2(amount), counterparty: $('#o-cp', m).value.trim() || null, comment: paymentText($('#o-cm', m).value.trim(), $('#o-doc', m).value.trim(), $('#o-purpose', m).value.trim()) };
  };
  const save = again => async () => {
    const row = collect(); if (!row) return;
    const ok = await run(async () => { if (isNew) await api.insert('ops', row); else await api.update('ops', op.id, row); if (afterSave) await afterSave(row); }, isNew ? 'Операция внесена' : 'Изменения сохранены');
    if (!ok) return;
    lastPreset = { op_date: row.op_date, account_id: row.account_id, object_id: row.object_id, branch_id: row.branch_id };
    closeModal(); if (again) openOpForm(null);
  };
  m.querySelector('[data-save]').onclick = save(false);
  m.querySelector('[data-more]') && (m.querySelector('[data-more]').onclick = save(true));
}

/* ---------- Отчёты ДДС / ОПУ ---------- */
function repControls(withBalance) {
  const r = S.rep;
  return `<div class="toolbar"><label>С<input type="month" id="r-from" value="${r.from}"></label><label>По<input type="month" id="r-to" value="${r.to}"></label>
    <label>Разрез<select id="r-mode"><option value="months" ${r.mode === 'months' ? 'selected' : ''}>По месяцам</option><option value="objects" ${r.mode === 'objects' ? 'selected' : ''}>По объектам</option></select></label>
    <label ${r.mode === 'objects' ? 'class="hidden"' : ''}>Объект<select id="r-obj"><option value="">Свод по всем</option>${opt(sObjects(), r.object, o => o.name + sfx(o))}</select></label></div>`;
}
function matrixTable(rep) {
  const cc = c => (rep.colClass ? ' ' + (rep.colClass[c] || '') : '');
  const cell = (row, v, c) => { const pc = row.type === 'percent'; return `<td class="num ${v < 0 ? 'neg' : ''}${c ? cc(c) : ''}">${v == null ? '' : pc ? (v === 0 ? '-' : fmt(v) + '%') : fmt(v)}</td>`; };
  return `<div class="tablewrap"><table class="rep"><thead><tr><th>Статья</th>${rep.colLabels.map((l, i) => `<th class="num${cc(rep.cols[i])}">${esc(l)}</th>`).join('')}<th class="num">Итого</th></tr></thead><tbody>
  ${rep.rows.map(r => r.type === 'section' ? `<tr class="section"><td colspan="${rep.cols.length + 2}">${esc(r.label === "Коммерческие" ? "Реклама и маркетинг" : r.label)}</td></tr>` : `<tr class="${r.type}"><td>${esc(r.label === "Коммерческие" ? "Реклама и маркетинг" : r.label)}</td>${rep.cols.map(c => cell(r, r.vals[c], c)).join('')}${cell(r, r.total)}</tr>`).join('')}
  </tbody></table></div>`;
}
function repArgs() {
  const r = S.rep;
  return { ops: sOps(), arts: S.articles, objects: labeled(sObjects()), accounts: sAccounts(), from: r.from, to: r.to <= r.from ? r.from : r.to, objectId: r.object ? +r.object : null, mode: r.mode };
}
let ddsExcluded = new Set();
try { ddsExcluded = new Set(JSON.parse(localStorage.getItem('cl_dds_excluded')) || []); } catch {}
let includeMtsensk = false;
try { includeMtsensk = localStorage.getItem('cl_dds_include_mtsensk') === 'true'; } catch {}
function reportOps(args, selected = args.ops) {
  const mtsensk = new Set(S.accounts.filter(a => /мценск/i.test(a.name)).map(a => a.id));
  const branches = new Set(S.accounts.filter(a => mtsensk.has(a.id)).map(a => a.branch_id));
  const mtsenskObjects = new Set(S.objects.filter(o => branches.has(o.branch_id) && /мценск|^мираторг$/i.test(o.name)).map(o => o.id));
  selected = selected.filter(o => includeMtsensk || !mtsensk.has(o.account_id));
  const articles = new Map(args.arts.map(a => [a.id, a]));
  const excludedTransfers = new Set(args.ops
    .filter(o => mtsensk.has(o.account_id) && articles.get(o.article_id)?.dds_section === 'internal')
    .map(o => [o.branch_id, o.op_date, o.amount].join('/')));
  const transit = args.arts.filter(a => /личные средства собственника .*транзит/i.test(a.name));
  return selected.filter(o => {
    if (includeMtsensk || !branches.has(o.branch_id)) return true;
    if (mtsenskObjects.has(o.object_id) || /мцен/i.test(o.comment || '')) return false;
    const key = [o.branch_id, o.op_date, o.amount].join('/');
    return !(excludedTransfers.has(key) && /третьего юрлица|средств.*АБК/i.test(o.comment || ''));
  }).map(o => {
    const article = articles.get(o.article_id);
    const incoming = /^Вложения/.test(article?.name) && /лоджик пост/i.test(o.comment);
    const outgoing = /^Возврат вложений/.test(article?.name) && /забрал свои личные, внесённые 17.09/i.test(o.comment);
    if (!incoming && !outgoing) return o;
    const target = transit.find(a => a.kind === article.kind);
    return target ? {...o, article_id:target.id} : o;
  });
}
function businessOps() {
  return reportOps({ops: S.ops, arts: S.articles});
}
function reportCheckpoint(accounts, selected, ops) {
  const date = '2026-09-01';
  const byAccount = new Map();
  const branches = new Set(S.accounts.filter(a => /мценск/i.test(a.name)).map(a => a.branch_id));
  for (const account of accounts.filter(a => branches.has(a.branch_id))) {
    const actual = balanceAt(date, [account], selected, S.articles);
    const calculated = balanceAt(date, [account], ops, S.articles);
    byAccount.set(account.id, r2(actual - calculated));
  }
  return {date, byAccount, total:r2([...byAccount.values()].reduce((sum,n) => sum+n,0))};
}

function gapTable(gaps) {
  if (!gaps.length) return '';
  const rows = gaps.map(g => {
    const period = fmtDate(g.start) + (g.end === g.start ? '' : ' — ' + fmtDate(g.end));
    return `<tr><td>${period}</td><td>${g.planned ? 'По плану' : 'По учёту'}</td><td>${fmtDate(g.peak)}</td><td class="num neg">${fmt(g.amount)} ₽</td></tr>`;
  });
  return `<h3>Кассовые разрывы на конец дня</h3><div class="tablewrap"><table><thead><tr><th>Период нехватки денег</th><th>Источник</th><th>Самая большая нехватка</th><th>Сколько нужно покрыть</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

function viewDds() {
  const args = repArgs();
  const mtsensk = new Set(args.accounts.filter(a => /мценск/i.test(a.name)).map(a => a.id));
  const toggle = mtsensk.size ? '<label class="toolbar"><input type="checkbox" data-mtsensk ' + (includeMtsensk ? 'checked' : '') + '> Включать обороты Мценска в ДДС</label>' : '';
  const choices = [
    ...S.branches.filter(b => !S.branch || String(b.id) === S.branch).map(b => ['b' + b.id, 'Филиал · ' + b.name]),
    ...args.accounts.filter(a => !mtsensk.has(a.id)).map(a => ['a' + a.id, a.name + sfx(a)])
  ];
  args.accounts = args.accounts.filter(a => !ddsExcluded.has('b' + a.branch_id) && (mtsensk.has(a.id) ? includeMtsensk : !ddsExcluded.has('a' + a.id)));
  const ids = new Set(args.accounts.map(a => a.id));


  const selected = args.ops.filter(o => ids.has(o.account_id));
  const articles = new Map(args.arts.map(a => [a.id, a]));
  args.ops = reportOps(args, selected);
  const adjustments = args.ops.filter(o => isAdjustment(articles.get(o.article_id)) && o.op_date &&
    ym(o.op_date) >= args.from && ym(o.op_date) <= args.to &&
    (args.mode === 'objects' || args.objectId == null || o.object_id === args.objectId));
  const details = adjustments.sort((a,b) => a.op_date.localeCompare(b.op_date)).map(o => {
    const account = args.accounts.find(a => a.id === o.account_id);
    return '<li>' + esc(o.op_date.split('-').reverse().join('.') + ' · ' + account.name + ' · ' +
      fmt(signed(o, articles.get(o.article_id))) + ' ₽ · ' + (o.comment || '')) + '</li>';
  });
  if (!includeMtsensk && args.mode === 'months' && args.objectId == null) {
    args.checkpoint = reportCheckpoint(args.accounts, selected, args.ops);
    const total = args.checkpoint.total;
    if (total && args.from <= '2026-09' && args.to >= '2026-08') {
      details.push('<li>01.09.2026 · Переход на сверенные начальные остатки · ' + fmt(total) +
        ' ₽ к историческому расчёту без Мценска. Только в отчёте.</li>');
    }
  }
  const audit = '<details><summary>Корректировки остатков · ручных записей (' + adjustments.length +
    ')</summary>' + (details.length ? '<ul>' + details.join('') + '</ul>' : '<p>Корректировок нет.</p>') + '</details>';
  const boxes = choices.map(([key, name]) => '<label><input type="checkbox" data-dds-key="' + key + '" ' + (ddsExcluded.has(key) ? '' : 'checked') + '> ' + esc(name) + '</label>').join(' ');
  const filter = '<details><summary>Филиалы и счета в ДДС · исключено: ' + choices.filter(([k]) => ddsExcluded.has(k)).length + '</summary><div class="toolbar">' + boxes + '</div></details>';
  const rep = ddsReport(args);
  return `<div class="card"><h3 style="margin-top:0">Движение денежных средств</h3>${repControls()}${toggle}${filter}${gapTable(rep.gaps)}${matrixTable(rep)}${audit}
  ${rep.balances ? `<div class="summary" style="margin-top:12px">${rep.balances.map(b => `<span>${esc(b.name)}: <b class="${b.value < 0 ? 'neg' : ''}">${fmt(b.value) === '-' ? '0' : fmt(b.value)}</b></span>`).join('')}</div>` : ''}</div>`;
}
function viewOpu() {
  return `<div class="card"><h3 style="margin-top:0">Отчёт о прибылях и убытках</h3>${repControls()}${matrixTable(opuReport({ ...repArgs(), ops: businessOps().filter(inBr) }))}</div>`;
}
function bindRep() {
  document.querySelectorAll('[data-mtsensk]').forEach(box => box.onchange = () => {
    includeMtsensk = box.checked;
    try { localStorage.setItem('cl_dds_include_mtsensk', String(includeMtsensk)); } catch {}
    render();
  });
  document.querySelectorAll('[data-dds-key]').forEach(box => box.onchange = () => {
    if (box.checked) ddsExcluded.delete(box.dataset.ddsKey);
    else ddsExcluded.add(box.dataset.ddsKey);
    try { localStorage.setItem('cl_dds_excluded', JSON.stringify([...ddsExcluded])); } catch {}
    render();
    const panel = document.querySelector('[data-dds-key]')?.closest('details');
    if (panel) panel.open = true;
  });
  const set = (id, k) => ($(id).onchange = () => { S.rep[k] = $(id).value; render(); });
  set('#r-from', 'from'); set('#r-to', 'to'); set('#r-mode', 'mode'); $('#r-obj') && set('#r-obj', 'object');
}

/* ---------- Рентабельность ---------- */
function viewProf() {
  const p = S.prof, to = p.to < p.from ? p.from : p.to;
  const d = profitability({ ops: businessOps().filter(inBr), arts: S.articles, objects: labeled(sObjects()), from: p.from, to });
  const row = (r, cls = '') => `<tr class="${cls}"><td>${esc(r.name)}</td><td class="num">${fmt(r.revenue)}</td><td class="num">${fmt(r.direct)}</td><td class="num ${r.margin < 0 ? 'neg' : ''}">${r.common ? "—" : fmt(r.margin)}</td><td class="num">${fmt(r.adm)}</td><td class="num">${fmt(r.com)}</td><td class="num">${fmt(r.agent)}</td><td class="num ${r.tax < 0 ? 'neg' : ''}">${fmt(r.tax)}</td><td class="num ${r.profit < 0 ? 'neg' : 'pos'}">${fmt(r.profit)}</td><td class="num ${r.rentab < 0 ? 'neg' : ''}">${r.rentab == null ? '' : fmt(r.rentab) + '%'}</td></tr>`;
  return `<div class="card"><h3 style="margin-top:0">Рентабельность по объектам</h3><div class="toolbar"><label>С<input type="month" id="p-from" value="${p.from}"></label><label>По<input type="month" id="p-to" value="${p.to}"></label></div>
  <div class="tablewrap"><table><thead><tr><th>Объект</th><th class="num">Выручка</th><th class="num">Прямые расходы</th><th class="num">Маржа</th><th class="num">Административные</th><th class="num">Реклама и маркетинг</th><th class="num">Агентские</th><th class="num">Налоги и прочее</th><th class="num">Прибыль</th><th class="num">Рентабельность</th></tr></thead><tbody>
  ${d.rows.sort((a, b) => b.profit - a.profit).map(r => row(r)).join('')}${row(d.subtotal, 'total')}</tbody></table></div>
  <p>Прибыль и рентабельность объектов показаны до вычета общих расходов.</p></div>
  <div class="card"><h3>Итог по ${multi() ? 'всем филиалам' : 'филиалу'}</h3>
  <table><tbody>
  <tr><td>Прибыль объектов</td><td class="num">${fmt(d.subtotal.profit)}</td></tr>
  ${d.common?.revenue ? `<tr><td>Выручка без привязки к объекту</td><td class="num">${fmt(d.common.revenue)}</td></tr>` : ''}
  ${d.common ? `<tr><td>Общие расходы</td><td class="num">${fmt(d.common.expenses)}</td></tr>` : ''}
  <tr class="total"><td>Чистая прибыль</td><td class="num ${d.total.profit < 0 ? 'neg' : ''}">${fmt(d.total.profit)}</td></tr>
  <tr class="total"><td>Рентабельность</td><td class="num">${d.total.rentab == null ? '—' : fmt(d.total.rentab) + '%'}</td></tr>
  </tbody></table></div>
  ${d.common ? `<div class="card"><details><summary>Состав общих расходов</summary>
  <h3>Справочно · уже учтено в чистой прибыли</h3>
  <table><tbody>${[['direct','Прямые расходы без объекта'],['adm','Административные расходы'],['com','Реклама и маркетинг'],['agent','Агентские'],['tax','Налоги и прочее']]
    .filter(([k]) => d.common[k]).map(([k,label]) => `<tr><td>${label}</td><td class="num">${fmt(d.common[k])}</td></tr>`).join('')}
  </tbody></table></details></div>` : ''}`;
}
function bindProf() { ['from', 'to'].forEach(k => ($('#p-' + k).onchange = () => { S.prof[k] = $('#p-' + k).value; render(); })); }

/* ---------- Собственники ---------- */
const sumOps = (ops, artId, from = null, to = null) => r2(ops.filter(o => o.op_date && o.article_id === artId && (!from || ym(o.op_date) >= from) && (!to || ym(o.op_date) <= to)).reduce((t, o) => t + Number(o.amount), 0));
// Возвраты: «Возврат дивидендов <имя>» уменьшает выплаченные дивиденды, «Возврат вложений <имя>» уменьшает вложенное
const retSum = (ops, name, from = null, to = null) => { const a = S.articles.find(x => x.name === name); return a ? sumOps(ops, a.id, from, to) : 0; };
const branchProfit = (b, from = '2000-01', to = '2999-12') => profitability({ ops: businessOps().filter(o => o.branch_id === b.id), arts: S.articles, objects: S.objects.filter(o => o.branch_id === b.id), from, to }).total;
function changeBranch(event) {
  S.branch = event.target.value;
  saveBranch();
  Object.assign(S.f, { objects: [], account: '', limit: 200 });
  S.rep.object = '';
  S.ownerObject = '';
  render();
}

function bindOwn() {
  $('#owner-branch').onchange = changeBranch;
  $('#owner-object').onchange = e => {
    S.ownerObject = e.target.value;
    render();
  };
  for (const key of ['from', 'to']) {
    $('#owner-' + key).onchange = e => {
      if (e.target.value) S.cons[key] = e.target.value;
      render();
    };
  }
}

// Только заказ ООО «Здоровье» (20) филиала Журавского (3).
function reportOwners(branch) {
  const owners = S.owners.filter(w => w.branch_id === branch.id && w.active);
  if (branch.id !== 3 || !S.objects.some(o => o.branch_id === 3 && o.id === 20)) return owners;
  const partner = owners.find(w => w.name === 'Андрей') || {
    name: 'Андрей', share: 0,
    dividend_article_id: S.articles.find(a => a.name === 'Дивиденды Андрей')?.id,
    contribution_article_id: S.articles.find(a => a.name === 'Вложения собственных средств Андрей')?.id
  };
  return [...owners.filter(w => w.name !== 'Андрей'), partner];
}

function viewOwn() {
  const from = S.cons.from, to = S.cons.to < from ? from : S.cons.to;
  const cols = monthList(from, to);
  const articles = new Map(S.articles.map(a => [a.id, a]));
  const choices = sObjects().filter(o => !o.is_common && byId(S.branches, o.branch_id)?.active);
  const selected = byId(choices, +S.ownerObject);
  const matches = o => !selected || o.object_id === selected.id;
  const data = businessOps().filter(matches);
  // Сводная роль получает выплаты без идентификатора объекта.
  const limited = selected && isOwner();
  const current = ym(todayStr());
  const forecastMonth = ym(nextMonth01(current));
  const historyStart = new Date(current + '-01T00:00:00Z');
  historyStart.setUTCMonth(historyStart.getUTCMonth() - 3);
  const history = monthList(historyStart.toISOString().slice(0,7), current).slice(0,3);
  const blocks = activeBranches().filter(b => (!S.branch || b.id === +S.branch) && (!selected || selected.branch_id === b.id)).map(b => {
    const ops = data.filter(o => o.branch_id === b.id);
    const objects = S.objects.filter(o => o.branch_id === b.id);
    const paid = month => ops.filter(o => ym(o.op_date) === month);
    const sum = (list, test) => r2(list.filter(o => test(articles.get(o.article_id), o)).reduce((n,o) => n + Number(o.amount), 0));
    const tax = a => a?.kind === 'expense' && (a.opu_group === 'Налоги' || /налог|взнос/i.test(a.name));
    // Резерв относится к филиалу целиком и не распределяется по отдельным объектам.
    const allReserves = b.id === 2 ? (isOwner() ? (S.taxReserves || []).filter(r => r.branch_id === b.id) :
      usnReserves({ planned: S.planned, ops: S.ops, arts: S.articles, branchId: b.id })) : [];
    const reserveByMonth = new Map(allReserves.map(r => [r.period, Number(r.amount)]));
    const results = cols.map(month => {
      const report = profitability({ops, arts:S.articles, objects, from:month, to:month});
      const result = report.total;
      result.healthProfit = report.rows.find(row => row.id === 20)?.profit ?? 0;
      const charges = sum(ops.filter(o => ym(o.period) === month), a => a?.opu_group === 'Налоги' && a.kind === 'expense');
      const reserve = selected ? 0 : (reserveByMonth.get(month) || 0);
      return {...result, reserve, distributable:r2(result.profit-reserve), charges, otherNet:r2(charges-result.tax),
        received:sum(paid(month), a => a?.opu_group === 'Выручка' && a.kind === 'income'), taxesPaid:sum(paid(month), tax)};
    });
    const rows = [];
    const section = label => rows.push({type:'section', label});
    const add = (label, values, type='article', total=r2(values.reduce((n,x) => n+x,0))) => {
      rows.push({label, type, vals:Object.fromEntries(cols.map((m,i) => [m, values[i]])), total});
      return total;
    };
    const metric = (name,key,type) => add(name,results.map(x => x[key]),type);
    if (!limited) { section('Деньги по дате оплаты, ₽');
    metric('Получено от клиентов','received');
    metric('Уплачено налогов и взносов','taxesPaid'); }
    section('Прибыль по периоду оказания услуг, ₽');
    const revenue = metric('Выручка за выполненные работы','revenue');
    metric('Прямые расходы на объекты','direct');
    const margin = metric('Маржинальная прибыль','margin','subtotal');
    const rate = (name,key,total) => add(name,results.map(x => x.revenue ? r2(x[key]*100/x.revenue) : null),'percent',revenue ? r2(total*100/revenue) : null);
    rate('Маржинальность','margin',margin);
    metric('Офис и управление','adm');
    metric('Реклама и маркетинг','com');
    metric('Агентские','agent');
    metric('Налоги и взносы по периодам','charges');
    metric('Прочие доходы за вычетом расходов','otherNet');
    const profit = metric('Чистая прибыль','profit','total');
    rate('Рентабельность по чистой прибыли','profit',profit);
    const reserveTotal = r2(results.reduce((n,r) => n+r.reserve,0));
    const distributable = r2(profit-reserveTotal);
    if (reserveTotal) {
      metric('Резерв УСН (оценка, не оплачено)','reserve');
      metric('Прибыль к распределению с резервом','distributable','total');
    }
    const owners = reportOwners(b).filter(w => !(selected && b.id === 3 && selected.id !== 20 && w.name === 'Андрей'));
    const splitHealth = b.id === 3 && objects.some(o => o.id === 20);
    const allocated = cols.map(() => 0);
    const full = r2(owners.reduce((n,w) => n + Number(w.share),0)) === 100;
    const money = n => (n === 0 ? '0' : fmt(n)) + ' ₽';
    const total = values => r2(values.reduce((sum,value) => sum + value,0));
    const ownerCards = owners.map((w,index) => {
      const amounts = id => cols.map(m => id ? sumOps(ops,id,m,m) : 0);
      const refunds = label => cols.map(m => retSum(ops,label + ' ' + w.name,m,m));
      const investments = amounts(w.contribution_article_id);
      const returned = refunds('Возврат вложений');
      const shares = results.map((r,i) => {
        if (splitHealth) {
          const sergey = r2(r.profit / 2);
          const andrey = r2(r.healthProfit * 0.35);
          if (w.name === 'Сергей') return sergey;
          if (w.name === 'Андрей') return andrey;
          if (w.name === 'Роман') return r2(r.profit - sergey - andrey);
        }
        const value = full && index === owners.length-1 ? r2(r.distributable-allocated[i]) : r2(r.distributable*Number(w.share)/100);
        allocated[i] += value;
        return value;
      });
      const dividends = amounts(w.dividend_article_id);
      const back = refunds('Возврат дивидендов');
      const due = r2(total(shares) - total(dividends) + total(back));
      const repay = r2(total(investments) - total(returned));
      const line = (label, amount, emphasis = false) =>
        `<tr class="${emphasis ? 'total' : ''}"><td>${label}</td><td class="num">${money(amount)}</td></tr>`;
      const balanceLine = (amount, positive, negative) =>
        line(amount < 0 ? negative : positive, Math.abs(amount), true);
      const monthly = (headers, series) => {
        const head = headers.map(h => '<th class="num">' + h + '</th>').join('');
        const cells = values => values.map(v => '<td class="num">' + money(v) + '</td>').join('');
        const body = cols.map((m,i) => `<tr><td>${monthLabel(m)}</td>${cells(series.map(values => values[i]))}</tr>`).join('');
        return `<div class="tablewrap"><table><thead><tr><th>Месяц</th>${head}</tr></thead>
          <tbody>${body}<tr class="total"><td>Итого</td>${cells(series.map(total))}</tr></tbody></table></div>`;
      };
      const label = selected && splitHealth ? (selected.id === 20 ? ({ 'Андрей': '35% прибыли', 'Роман': '15% прибыли' }[w.name] || '50% прибыли') : '50% прибыли') : splitHealth && w.name === 'Андрей' ? '35% только по «Здоровью»'
        : splitHealth && w.name === 'Роман' ? '15% по «Здоровью», 50% по остальным'
        : fmt(Number(w.share)) + '% прибыли';
      if (limited) return `<article class="owner-report"><h3>${esc(w.name)} · ${label}</h3>
        <table>${line('По доле в прибыли',total(shares),true)}</table>
        <details><summary>Посмотреть по месяцам</summary>${monthly(['Доля прибыли'],[shares])}</details></article>`;
      return `<article class="owner-report">
        <h3>${esc(w.name)} · ${label}</h3>
        <h4>Дивиденды</h4>
        <table><tbody>
          ${line(reserveTotal ? 'По доле после резерва УСН' : 'По доле в прибыли',total(shares))}
          ${line('Получено',total(dividends))}
          ${back.some(Boolean) ? line('Возвращено компании',total(back)) : ''}
          ${balanceLine(due,'Осталось выплатить','Получено сверх доли прибыли')}
        </tbody></table>
        <h4>Расходы бизнеса из личных денег</h4>
        <table><tbody>
          ${line('Вложено в бизнес',total(investments))}
          ${line('Компания вернула',total(returned))}
          ${balanceLine(repay,'Осталось возместить','Возмещено сверх вложений периода')}
        </tbody></table>
        <details><summary>Посмотреть по месяцам</summary>
          <h3>${esc(w.name)} · дивиденды</h3>
          ${monthly(['Доля прибыли','Получено','Возвращено'],[shares,dividends,back])}
          <h3>${esc(w.name)} · расходы бизнеса</h3>
          ${monthly(['Вложено','Возмещено'],[investments,returned])}
        </details>
      </article>`;
    });
    const plans = reportOps({ops:S.planned.filter(p => p.branch_id === b.id && matches(p)), arts:S.articles});
    const planned = expandPlanned(plans,forecastMonth+'-01',nextMonth01(forecastMonth)).filter(p => ym(p.date) === forecastMonth && tax(articles.get(p.article_id)));
    const enough = history.every(m => paid(m).length);
    const estimate = planned.length ? sum(planned,tax) : enough ? r2(history.reduce((n,m) => n+sum(paid(m),tax),0)/3) : null;
    const source = planned.length ? 'План из платёжного календаря' : enough ? 'Оценка по средним выплатам за ' + perLabel(history[0],history[2]) : 'Недостаточно данных за три месяца';
    return `<div class="card"><h3>${esc(b.name)}${selected ? " · " + esc(selected.name) : ""} · ${perLabel(from,to)}</h3>
      <div class="summary"><span>Чистая прибыль <b>${money(profit)}</b></span>
        ${reserveTotal ? `<span>Резерв УСН (предварительно) <b>${money(reserveTotal)}</b></span><span>К распределению после резерва <b>${money(distributable)}</b></span>` : ''}
        ${selected && allReserves.some(r => cols.includes(r.period)) ? '<span class="muted">Резерв УСН учтён только в своде филиала по всем объектам.</span>' : ''}
        <span>Маржинальность <b>${revenue ? fmt(r2(100*margin/revenue))+'%' : '—'}</b></span>
        <span>Рентабельность <b>${revenue ? fmt(r2(100*profit/revenue))+'%' : '—'}</b></span></div>
      <div class="owner-grid">${ownerCards.join('') || '<p>Для филиала ещё не указаны собственники.</p>'}</div>
      <details class="owner-business"><summary>Как рассчитана прибыль и сколько запланировать на налоги</summary>
        <h3>Доходы и расходы по месяцам</h3>
        ${matrixTable({cols,colLabels:cols.map(monthLabel),rows})}
        <div class="summary"><span>Налоги и взносы · ${monthLabel(forecastMonth)} <b>${estimate == null ? '—' : money(estimate)}</b></span><span>${source}</span></div>
      </details></div>`;
  });
  return `<div class="card"><h3>Расчёты с собственниками</h3><div class="toolbar"><label>С<input type="month" id="owner-from" value="${from}"></label><label>По<input type="month" id="owner-to" value="${to}"></label>
    <label>Филиал<select id="owner-branch">${opt(activeBranches(), S.branch, undefined, 'Все филиалы')}</select></label>
    <label>Объект<select id="owner-object">${opt(labeled(choices), selected?.id, undefined, 'Все объекты')}</select></label></div>
    ${selected ? '<p class="muted">Учитываются только операции выбранного объекта. Общие расходы филиала исключены.</p>' : ''}
    ${limited ? '<p class="muted">Выплаты и возмещения доступны в своде по всем объектам.</p>' : ''}
    <p class="muted">${isMainBranchSelected() ? (includeMtsensk ? 'С Мценском. ' : 'Без Мценска. ') : ''}Расчёт за выбранный период без долгов прошлых месяцев. Дивиденды рассчитаны по доле в чистой прибыли с учётом убытков. ${to >= current ? 'Текущий месяц предварительный.' : ''}</p></div>` + blocks.join('');
}

/* ---------- Свод по филиалам ---------- */
const nextMonth01 = k => { let [y, m] = k.split('-').map(Number); m++; if (m > 12) { m = 1; y++; } return `${y}-${String(m).padStart(2, '0')}-01`; };
function consData() {
  const c = S.cons, to = c.to < c.from ? c.from : c.to, end = nextMonth01(to);
  return activeBranches().filter(b => !isOwner() || !S.branch || b.id === +S.branch).map(b => {
    const ops = businessOps().filter(o => o.branch_id === b.id), t = branchProfit(b, c.from, to);
    const recipients = [...S.owners.filter(w => w.branch_id === b.id), ...reportOwners(b)].filter(w => w.dividend_article_id);
    const divIds = new Set(recipients.map(w => w.dividend_article_id));
    const owNames = [...new Set(recipients.map(w => w.name))];
    const div = r2([...divIds].reduce((s, id) => s + sumOps(ops, id, c.from, to), 0) - owNames.reduce((s, n) => s + retSum(ops, 'Возврат дивидендов ' + n, c.from, to), 0));
    const accounts = S.accounts.filter(a => a.branch_id === b.id && (includeMtsensk || !/мценск/i.test(a.name)));
    const cash = isOwner()
      ? r2(S.cash.filter(x => x.branch_id === b.id && x.month < end).reduce((n,x) => n + Number(x.delta), 0))
      : balanceAt(end, accounts, S.ops, S.articles);
    return { name: b.name, revenue: t.revenue, direct: t.direct, other: t.other, profit: t.profit, rentab: t.revenue ? r2(t.profit / t.revenue * 100) : null, div, cash };
  });
}
function viewCons() {
  const c = S.cons, rows = consData();
  const tot = rows.reduce((a, r) => ({ revenue: a.revenue + r.revenue, direct: a.direct + r.direct, other: a.other + r.other, profit: a.profit + r.profit, div: a.div + r.div, cash: a.cash + r.cash }), { revenue: 0, direct: 0, other: 0, profit: 0, div: 0, cash: 0 });
  const line = (r, cls = '') => `<tr class="${cls}"><td>${esc(r.name)}</td><td class="num">${fmt(r2(r.revenue))}</td><td class="num">${fmt(r2(r.direct))}</td><td class="num">${fmt(r2(r.other))}</td><td class="num ${r.profit < 0 ? 'neg' : 'pos'}">${fmt(r2(r.profit))}</td><td class="num">${r.revenue ? fmt(r2(r.profit / r.revenue * 100)) + '%' : ''}</td><td class="num">${fmt(r2(r.div))}</td><td class="num ${r.cash < 0 ? 'neg' : ''}">${fmt(r2(r.cash)) === '-' ? '0' : fmt(r2(r.cash))}</td></tr>`;
  return `<div class="card"><h3 style="margin-top:0">Финансовый результат по филиалам</h3><div class="toolbar"><label>С<input type="month" id="k-from" value="${c.from}"></label><label>По<input type="month" id="k-to" value="${c.to}"></label></div>
  <div class="tablewrap"><table><thead><tr><th>Филиал</th><th class="num">Выручка</th><th class="num">Прямые расходы</th><th class="num">Прочие расходы</th><th class="num">Прибыль</th><th class="num">Рентабельность</th><th class="num">Выплачено дивидендов</th><th class="num">Остаток денег на конец периода</th></tr></thead><tbody>
  ${rows.map(r => line(r)).join('')}${line({ name: 'Итого по JustClean', ...tot }, 'total')}</tbody></table></div></div>`;
}
function bindCons() { ['from', 'to'].forEach(k => ($('#k-' + k).onchange = () => { S.cons[k] = $('#k-' + k).value; render(); })); }

/* ---------- Платёжный календарь ---------- */
function calDefaults() {
  const t = todayStr(), y = t.slice(0, 4), d = new Date(t + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 2);
  const plus2 = d.toISOString().slice(0, 7);
  return { from: y + '-01', to: plus2 > y + '-12' ? plus2 : y + '-12', month: t.slice(0, 7), view: 'months', object: '' };
}
function viewCal() {
  const c = S.cal, today = todayStr(), days = c.view === 'days';
  const from = days ? c.month : c.from, to = days ? c.month : (c.to < c.from ? c.from : c.to);
  const accounts = sAccounts().filter(a => includeMtsensk || !/мценск/i.test(a.name));
  const ops = businessOps().filter(inBr);
  const checkpoint = includeMtsensk ? null : reportCheckpoint(accounts.filter(a => a.in_calendar !== false), sOps(), ops);
  const d = payCalendar({ ops, checkpoint, planned: reportOps({ops:sPlanned(), arts:S.articles}), arts: S.articles, objects: labeled(sObjects()), accounts, from, to, today, objectId: c.object ? +c.object : null, view: days ? 'days' : 'months' });
  d.colLabels = d.cols.map((k, i) => (days ? d.colLabels[i] : monthLabel(k)) + ' ' + d.status[k]);
  d.colClass = Object.fromEntries(d.cols.map(k => [k, d.status[k] === 'план' ? 'plancol' : d.status[k] === 'факт' ? '' : 'nowcol']));
  const sumB = v => (fmt(v) === '-' ? '0' : fmt(v));
  const summary = d.withBalance ? `<div class="summary"><span>Остаток на сегодня: <b class="${d.todayBalance < 0 ? 'neg' : ''}">${sumB(d.todayBalance)}</b></span><span>Остаток на конец периода (с учётом плана): <b class="${d.closing < 0 ? 'neg' : ''}">${sumB(d.closing)}</b></span>${d.skipped.length ? `<span class="muted">Не учтены счета: ${esc(d.skipped.map(a => a.name).join(', '))}</span>` : ''}</div>`
    : '<div class="summary"><span class="muted">Выбран один объект: показаны только его поступления и платежи, остатки по счетам не считаются</span></div>';
  const objs = sObjects().filter(o => o.active || d.items.some(i => i.object_id === o.id));
  const period = days ? `<label>Месяц<input type="month" id="c-month" value="${c.month}"></label>` : `<label>С<input type="month" id="c-from" value="${c.from}"></label><label>По<input type="month" id="c-to" value="${c.to}"></label>`;
  const toolbar = `<div class="toolbar">${period}
    <label>Вид<select id="c-view"><option value="months" ${!days ? 'selected' : ''}>По месяцам</option><option value="days" ${days ? 'selected' : ''}>По дням</option></select></label>
    <label>Объект<select id="c-obj"><option value="">Все объекты</option>${labeled(objs).map(o => `<option value="${o.id}" ${String(o.id) === String(c.object) ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></label>
    <span class="spacer"></span>${isEditor() ? '<button class="btn primary" id="add-plan">Добавить платёж</button>' : ''}</div>`;
  const plans = d.items.filter(i => i.kind === 'plan');
  const notice = !d.withBalance || to < ym(today) ? '' : plans.some(i => i.sign < 0)
    ? (d.gaps.some(g => g.planned) ? '' : '<p>По внесённым платежам нехватки денег на конец дня нет.</p>')
    : '<p class="muted">Нет плановых расходов за выбранный период. Для прогноза добавьте предстоящие платежи.</p>';
  const planList = !days ? '' : `<h3>Плановые платежи за ${esc(monthLabel(c.month))}</h3>${plans.length ? `<div class="tablewrap"><table><thead><tr><th>Дата</th><th>Статья</th><th>Объект</th><th>Счёт</th><th>Комментарий</th><th class="num">Сумма</th><th></th></tr></thead><tbody>
    ${plans.map(i => `<tr class="planrow ${i.overdue ? 'overdue' : ''}"><td>${fmtDate(i.date)}${i.overdue ? ` <span class="badge warn">просрочено с ${fmtDate(i.plan_date_orig)}</span>` : ''}${i.recurrence === 'monthly' ? ' <span class="badge">ежемесячно</span>' : ''}</td>
    <td>${esc(artName(i.article_id))}</td><td>${esc(objName(i.object_id))}</td><td>${i.account_id ? esc(accName(i.account_id)) : ''}</td><td>${esc(i.comment)}</td><td class="num ${i.sign < 0 ? 'neg' : 'pos'}">${fmt(i.sign * i.amount)}</td>
    <td>${isEditor() ? `<button class="link" data-paid="${i.plan_id}|${i.plan_date_orig || i.date}|${i.date}">Оплачено</button><button class="link" data-pedit="${i.plan_id}">Изменить</button><button class="link danger" data-pdel="${i.plan_id}">Удалить</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Плановых платежей в этом месяце нет</p>'}`;
  return `<div class="card"><h3 style="margin-top:0">Платёжный календарь</h3>${toolbar}${summary}${gapTable(d.gaps)}${notice}${matrixTable(d)}${planList}</div>`;
}
function bindCal() {
  [['from', 'c-from'], ['to', 'c-to'], ['month', 'c-month'], ['view', 'c-view'], ['object', 'c-obj']].forEach(([k, id]) => $('#' + id) && ($('#' + id).onchange = () => { S.cal[k] = $('#' + id).value; render(); }));
  $('#add-plan') && ($('#add-plan').onclick = () => openPlanForm(null));
  document.querySelectorAll('[data-pedit]').forEach(b => (b.onclick = () => openPlanForm(byId(S.planned, +b.dataset.pedit))));
  document.querySelectorAll('[data-pdel]').forEach(b => (b.onclick = async () => {
    const p = byId(S.planned, +b.dataset.pdel);
    const txt = p.recurrence === 'monthly' ? `Удалить весь ежемесячный платёж: ${artName(p.article_id)}, ${fmt(Number(p.amount))}?` : `Удалить платёж: ${artName(p.article_id)}, ${fmt(Number(p.amount))}?`;
    if (await confirmDialog(txt)) run(() => api.remove('planned', p.id), 'Платёж удалён');
  }));
  document.querySelectorAll('[data-paid]').forEach(b => (b.onclick = () => {
    const [id, planDate, payDate] = b.dataset.paid.split('|'), p = byId(S.planned, +id), a = byId(S.articles, p.article_id), date = payDate || planDate;
    openOpForm(null, { branch_id: p.branch_id, op_date: date, account_id: p.account_id || '', article_id: p.article_id, object_id: p.object_id, amount: p.amount, comment: p.comment || '', period: a.opu_group ? (usnReservePeriod(p) || date.slice(0, 7)) + '-01' : null },
      () => api.update('planned', p.id, { done_dates: [...(p.done_dates || []), planDate] }));
  }));
}
function openPlanForm(p) {
  const brInit = p ? p.branch_id : defaultBranch();
  const init = p || { plan_date: todayStr(), article_id: '', object_id: '', account_id: '', amount: '', comment: '', recurrence: 'none', until: null };
  const m = openModal(`<h3>${p ? 'Изменить платёж' : 'Новый платёж'}</h3><div class="form">
    ${branchField('p-br', brInit, !!p)}
    <label>Дата<input type="date" id="p-date" value="${esc(init.plan_date)}"></label>
    <label>Сумма<input id="p-amt" inputmode="decimal" value="${init.amount === '' ? '' : String(init.amount).replace('.', ',')}"></label>
    <label class="full">Статья<select id="p-art">${opt(activeArts(), init.article_id, undefined, 'Выберите')}</select></label>
    <label>Объект<select id="p-obj">${refOpts(S.objects, brInit, init.object_id, 'Выберите')}</select></label>
    <label>Счёт<select id="p-acc">${refOpts(S.accounts, brInit, init.account_id, 'Не указан')}</select></label>
    <label class="full">Комментарий<input id="p-cm" value="${esc(init.comment)}"></label>
    <label>Повтор<select id="p-rec"><option value="none" ${init.recurrence === 'none' ? 'selected' : ''}>Разовый</option><option value="monthly" ${init.recurrence === 'monthly' ? 'selected' : ''}>Ежемесячно</option></select></label>
    <label id="p-until-l">Повторять до<input type="month" id="p-until" value="${init.until ? ym(init.until) : ''}"></label>
    <div class="err" id="p-err"></div></div><div class="actions"><button class="btn" data-cancel>Отмена</button><button class="btn primary" data-save>Сохранить</button></div>`);
  const sync = () => $('#p-until-l', m).classList.toggle('hidden', $('#p-rec', m).value !== 'monthly');
  $('#p-br', m).onchange = () => { const b = +$('#p-br', m).value; $('#p-acc', m).innerHTML = refOpts(S.accounts, b, null, 'Не указан'); $('#p-obj', m).innerHTML = refOpts(S.objects, b, null, 'Выберите'); };
  $('#p-rec', m).onchange = sync; sync();
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const err = t => ($('#p-err', m).textContent = t);
    const amount = parseAmount($('#p-amt', m).value), date = $('#p-date', m).value;
    if (!date) return err('Укажите дату'); if (!$('#p-art', m).value) return err('Выберите статью'); if (!$('#p-obj', m).value) return err('Выберите объект'); if (!(amount > 0)) return err('Введите сумму больше нуля');
    const rec = $('#p-rec', m).value, u = $('#p-until', m).value;
    let until = null; if (rec === 'monthly' && u) { const [y, mo] = u.split('-').map(Number); until = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); }
    const row = { branch_id: +$('#p-br', m).value, plan_date: date, article_id: +$('#p-art', m).value, object_id: +$('#p-obj', m).value, account_id: $('#p-acc', m).value ? +$('#p-acc', m).value : null, amount: r2(amount), comment: $('#p-cm', m).value.trim() || null, recurrence: rec, until };
    if (await run(() => (p ? api.update('planned', p.id, row) : api.insert('planned', row)), p ? 'Изменения сохранены' : 'Платёж внесён')) closeModal();
  };
}

/* ---------- Справочники ---------- */
const SEC = { operating: 'Операционная', investing: 'Инвестиционная', financing: 'Финансовая', internal: 'Перемещения (не в потоке)' };
const OPU_GROUPS = ['Выручка', 'Прямые расходы', 'Административные', 'Коммерческие', 'Агентские', 'Прочие доходы и расходы', 'Налоги'];
const REFS = {
  objects: { title: 'Объекты', table: 'objects', cols: [['Филиал', o => esc(brName(o.branch_id))], ['Название', o => esc(o.name)], ['Юрлицо', o => esc(o.legal_entity)], ['Тип', o => (o.is_common ? 'Общие расходы' : '')]] },
  accounts: { title: 'Счета', table: 'accounts', cols: [['Филиал', o => esc(brName(o.branch_id))], ['Название', o => esc(o.name)], ['Остаток на начало', o => fmt(Number(o.opening_balance)) === '-' ? '0' : fmt(Number(o.opening_balance))], ['Дата остатка', o => fmtDate(o.opening_date)], ['В платёжном календаре', o => (o.in_calendar === false ? 'нет' : 'да')]] },
  branches: { title: 'Филиалы', table: 'branches', cols: [['Название', o => esc(o.name)]] },
  owners: { title: 'Собственники', table: 'owners', cols: [['Филиал', o => esc(brName(o.branch_id))], ['Собственник', o => esc(o.name)], ['Доля, %', o => fmt(Number(o.share))], ['Статья дивидендов', o => esc(artName(o.dividend_article_id))], ['Статья вложений', o => esc(artName(o.contribution_article_id))]] },
  articles: { title: 'Статьи', table: 'articles', cols: [['Название', o => esc(o.name)], ['Вид', o => (o.kind === 'income' ? 'Доход' : 'Расход')], ['ДДС', o => SEC[o.dds_section]], ['ОПУ', o => esc(o.opu_group ? opuGroup(o) : 'не входит')]] },
};
const refList = k => ({ objects: sObjects(), accounts: sAccounts(), owners: S.owners.filter(inBr) }[k] || S[REFS[k].table]);
function viewRef() {
  const tabs = [...Object.entries(REFS).map(([k, v]) => [k, v.title]), ...(isEditor() ? [['access', 'Доступ']] : [])];
  let body;
  if (S.refTab === 'access') {
    body = `<p>Собственник видит отчёты всех филиалов без журнала операций, редактирования и выгрузки Excel.</p>${S.ownerReady ? '' : '<p>Для активации роли администратору нужно выполнить <a href="sql/005_owner_reports.sql" target="_blank" rel="noopener">скрипт роли</a> в Supabase и обновить страницу.</p>'}<div class="tablewrap"><table><thead><tr><th>Email</th><th>Роль</th><th></th></tr></thead><tbody>${S.members.map(u => `<tr><td>${esc(u.email)}</td><td>${u.user_id === S.user.id ? 'редактор (вы)' : `<select data-role="${u.user_id}"><option value="pending" ${u.role === 'pending' ? 'selected' : ''}>ожидает</option><option value="owner" ${S.ownerReady ? '' : 'disabled'} ${u.role === 'owner' ? 'selected' : ''}>собственник</option><option value="viewer" ${u.role === 'viewer' ? 'selected' : ''}>просмотр</option><option value="editor" ${u.role === 'editor' ? 'selected' : ''}>редактор</option></select>`}</td><td>${u.user_id === S.user.id ? '' : `<button class="link danger" data-mdel="${u.user_id}">Убрать доступ</button>`}</td></tr>`).join('')}</tbody></table></div>`;
  } else {
    const R = REFS[S.refTab], list = refList(S.refTab);
    body = `<div class="tablewrap"><table><thead><tr>${R.cols.map(c => `<th>${c[0]}</th>`).join('')}<th>Статус</th><th></th></tr></thead><tbody>${list.map(o => `<tr class="${o.active ? '' : 'muted'}">${R.cols.map(c => `<td>${c[1](o)}</td>`).join('')}<td><span class="badge ${o.active ? '' : 'off'}">${o.active ? 'активен' : 'в архиве'}</span></td><td>${isEditor() ? `<button class="link" data-redit="${o.id}">Изменить</button>${o.is_common ? '' : `<button class="link ${o.active ? 'danger' : ''}" data-rarch="${o.id}">${o.active ? 'В архив' : 'Вернуть'}</button>`}` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  }
  return `<div class="card"><div class="tabs">${tabs.map(([k, t]) => `<button data-reftab="${k}" class="${S.refTab === k ? 'on' : ''}">${t}</button>`).join('')}</div>
   ${isEditor() && S.refTab !== 'access' ? '<p><button class="btn primary" id="add-ref">Добавить</button></p>' : ''}${body}</div>`;
}
function bindRef() {
  document.querySelectorAll('[data-reftab]').forEach(b => (b.onclick = () => { S.refTab = b.dataset.reftab; render(); }));
  $('#add-ref') && ($('#add-ref').onclick = () => openRefForm(null));
  document.querySelectorAll('[data-redit]').forEach(b => (b.onclick = () => openRefForm(byId(S[REFS[S.refTab].table], +b.dataset.redit))));
  document.querySelectorAll('[data-rarch]').forEach(b => (b.onclick = async () => {
    const R = REFS[S.refTab], o = byId(S[R.table], +b.dataset.rarch);
    if (o.active && !(await confirmDialog(`Отправить в архив: ${o.name}?`, 'В архив'))) return;
    run(() => api.update(R.table, o.id, { active: !o.active }), o.active ? 'Отправлено в архив' : 'Возвращено');
  }));
  document.querySelectorAll('[data-role]').forEach(s => (s.onchange = async () => {
    const saved = await run(() => api.updateMember(s.dataset.role, { role: s.value }), 'Роль изменена');
    if (!saved) render();
  }));
  document.querySelectorAll('[data-mdel]').forEach(b => (b.onclick = async () => { if (await confirmDialog('Убрать доступ у этого пользователя?', 'Убрать')) run(() => api.removeMember(b.dataset.mdel), 'Доступ убран'); }));
}
function openRefForm(o) {
  const k = S.refTab, R = REFS[k], isNew = !o;
  const brSel = `<label class="full">Филиал<select id="x-br" ${isNew ? '' : 'disabled'}>${opt(S.branches.filter(b => b.active || b.id === o?.branch_id), o?.branch_id || defaultBranch())}</select></label>`;
  const artsOf = kind => activeArts().filter(a => a.kind === kind && a.dds_section === 'financing');
  const fields = {
    branches: `<label class="full">Название<input id="x-name" value="${esc(o?.name)}"></label>`,
    owners: `${brSel}<label class="full">Собственник<input id="x-name" value="${esc(o?.name)}"></label><label>Доля, %<input id="x-share" inputmode="decimal" value="${o ? String(o.share).replace('.', ',') : '50'}"></label>
      <label class="full">Статья дивидендов<select id="x-div">${opt(artsOf('expense'), o?.dividend_article_id, undefined, 'Выберите')}</select></label><label class="full">Статья вложений<select id="x-con">${opt(artsOf('income'), o?.contribution_article_id, undefined, 'Выберите')}</select></label>`,
    objects: `${brSel}<label class="full">Название<input id="x-name" value="${esc(o?.name)}"></label><label class="full">Юрлицо<input id="x-legal" value="${esc(o?.legal_entity)}"></label>`,
    accounts: `${brSel}<label class="full">Название<input id="x-name" value="${esc(o?.name)}"></label><label>Остаток на начало<input id="x-bal" inputmode="decimal" value="${o ? String(o.opening_balance).replace('.', ',') : '0'}"></label><label>Дата остатка<input type="date" id="x-date" value="${o?.opening_date || '2026-01-01'}"></label><label class="full check"><input type="checkbox" id="x-cal" ${o?.in_calendar === false ? '' : 'checked'}> Учитывать в платёжном календаре</label>`,
    articles: `<label class="full">Название<input id="x-name" value="${esc(o?.name)}"></label>
      <label>Вид<select id="x-kind"><option value="income" ${o?.kind === 'income' ? 'selected' : ''}>Доход</option><option value="expense" ${!o || o.kind === 'expense' ? 'selected' : ''}>Расход</option></select></label>
      <label>Раздел ДДС<select id="x-sec">${Object.entries(SEC).map(([v, t]) => `<option value="${v}" ${o?.dds_section === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="full">Группа ОПУ<select id="x-opu"><option value="">Не входит в ОПУ</option>${OPU_GROUPS.map(g => `<option ${o && opuGroup(o) === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>`,
  }[k];
  const m = openModal(`<h3>${isNew ? 'Добавить' : 'Изменить'}: ${R.title.toLowerCase()}</h3><div class="form">${fields}<div class="err" id="x-err"></div></div><div class="actions"><button class="btn" data-cancel>Отмена</button><button class="btn primary" data-save>Сохранить</button></div>`);
  m.querySelector('[data-cancel]').onclick = closeModal;
  m.querySelector('[data-save]').onclick = async () => {
    const err = t => ($('#x-err', m).textContent = t), name = $('#x-name', m).value.trim();
    if (!name) return err('Введите название');
    const bid = isNew && $('#x-br', m) ? +$('#x-br', m).value : o?.branch_id;
    if (S[R.table].some(x => x.name.toLowerCase() === name.toLowerCase() && x.id !== o?.id && (k === 'branches' || k === 'articles' || x.branch_id === bid))) return err('Такое название уже есть');
    let row;
    if (k === 'branches') row = { name };
    if (k === 'owners') { const sh = parseAmount($('#x-share', m).value); if (!(sh > 0 && sh <= 100)) return err('Доля должна быть больше 0 и не больше 100'); row = { ...(isNew ? { branch_id: bid } : {}), name, share: r2(sh), dividend_article_id: +$('#x-div', m).value || null, contribution_article_id: +$('#x-con', m).value || null }; }
    if (k === 'objects') row = { ...(isNew ? { branch_id: bid } : {}), name, legal_entity: $('#x-legal', m).value.trim() || null };
    if (k === 'accounts') { const b = parseAmount($('#x-bal', m).value); if (Number.isNaN(b)) return err('Введите остаток числом'); if (!$('#x-date', m).value) return err('Укажите дату остатка'); row = { ...(isNew ? { branch_id: bid } : {}), name, opening_balance: r2(b), opening_date: $('#x-date', m).value, in_calendar: $('#x-cal', m).checked }; }
    if (k === 'articles') row = { name, kind: $('#x-kind', m).value, dds_section: $('#x-sec', m).value, opu_group: $('#x-opu', m).value || null, ...(isNew ? { sort: 500 } : {}) };
    if (await run(() => (isNew ? api.insert(R.table, row) : api.update(R.table, o.id, row)), isNew ? 'Данные внесены' : 'Изменения сохранены')) closeModal();
  };
}

boot();
function openBankImport() {
  const modal = openModal('<h3>Загрузка банковской выписки</h3><label>XLSX СберБизнес / Т-Банк или PDF СберБизнес<input type="file" accept=".xlsx,.pdf"></label><p data-status></p><div data-review></div><div class="actions"><button class="btn" data-close>Закрыть</button></div>');
  const status = modal.querySelector('[data-status]'), review = modal.querySelector('[data-review]');
  modal.querySelector('[data-close]').onclick = closeModal;
  const input = modal.querySelector('input');
  input.onchange = async () => {
    review.replaceChildren();
    const file = input.files[0]; if (!file) return;
    input.disabled = true; status.textContent = 'Чтение выписки…';
    try {
      const statement = await readStatement(file);
      const totals = kind => fmt(statement.items.filter(x=>x.kind===kind).reduce((a,b)=>a+Math.round(b.amount*100),0)/100);
      status.textContent = statement.period + ' · Счёт ' + statement.account + ' · Операций: ' + statement.items.length + ' · Дебет ' + totals('expense') + ' ₽ · Кредит ' + totals('income') + ' ₽. Обороты проверены.';
      const accounts=sAccounts().filter(a=>a.active);
      const registered=await api.statementBindings(statement.account);
      const binding=accountBinding(statement.account,registered,S.ops,accounts);
      if(binding.error) throw Error(binding.error);
      const available=binding.id?accounts.filter(a=>String(a.id)===binding.id):accounts;
      review.innerHTML = '<label>Счёт в приложении<select data-account>' + opt(available,binding.id,a=>a.name+' · '+brName(a.branch_id),'Выберите счёт') + '</select></label><p data-binding></p><div data-lines></div>';
      const selector = review.querySelector('[data-account]'), lines = review.querySelector('[data-lines]');
      review.querySelector('[data-binding]').textContent=binding.id?'Счёт ранее подтверждён: привязка сохранена.':'Первый импорт: проверьте соответствие банковского счёта, внутреннего счёта и филиала.';
      selector.disabled=!!binding.id;
      selector.onchange = () => {
        lines.replaceChildren();
        const acc = byId(S.accounts,+selector.value); if (!acc) return;
        const objects = S.objects.filter(o=>o.active && o.branch_id===acc.branch_id);
        const decisions = reviewStatement(statement,acc,S.ops,S.articles,objects);
        if(decisions.some(x=>x.status==='conflict')){lines.textContent=' Найдена операция с другим счётом. Импорт заблокирован.';return;}
        const form = document.createElement('form');
        lines.append(form);
        const summary=document.createElement('p'); summary.setAttribute('data-summary',''); form.append(summary);
        const actions=document.createElement('div');actions.className='actions';
        actions.innerHTML='<button type="button" class="btn" data-suggested>Выбрать только с обеими подсказками</button><button type="button" class="btn" data-new>Выбрать все новые</button>';
        form.append(actions);
        const fields=[];
        const refresh=()=>{
          const selected=fields.filter(x=>x.check.checked), unresolved=selected.filter(x=>!x.art.value||!x.obj.value);
          const already=decisions.filter(x=>x.status==='existing').length, possible=decisions.filter(x=>x.status==='possible').length;
          const amount=kind=>fmt(selected.filter(x=>x.item.kind===kind).reduce((a,x)=>a+Math.round(x.item.amount*100),0)/100);
          summary.textContent='Уже внесено: '+already+' · Возможные дубли: '+possible+' · Выбрано: '+selected.length+' · Без статьи/объекта: '+unresolved.length+' · Осталось вне загрузки: '+(statement.items.length-already-selected.length)+' · Выбрано дебет '+amount('expense')+' ₽ / кредит '+amount('income')+' ₽.';
          if(save) save.disabled=unresolved.length>0 || (statement.items.length>0 && !selected.length);
        };
        let save;
        for (const [i,item] of statement.items.entries()) {
          const decision=decisions[i], possible=decision.status==='possible';
          const field = document.createElement('fieldset');
          const arts = activeArts().filter(a=>a.kind===item.kind);
          field.innerHTML = '<legend>'+fmtDate(item.date)+' · '+(item.kind==='income'?'+':'−')+fmt(item.amount)+' ₽</legend><strong>'+esc(item.counterparty)+'</strong><p>'+esc(item.comment)+'</p>';
          form.append(field);
          if (decision.status==='existing') {field.append('Уже внесена, повторно не загружается');continue;}
          field.innerHTML += '<label><input type="checkbox" data-index="'+i+'" '+(possible?'':'checked')+'> '+(possible?esc(decision.reason)+'. Подтвердить отдельную операцию':'Включить в загрузку')+'</label><label>Статья<select required data-art>'+opt(arts,null,undefined,'Выберите')+'</select></label><label>Объект<select required data-obj>'+opt(objects,null,undefined,'Выберите')+'</select></label><label>Месяц начисления<input type="month" data-period value="'+item.date.slice(0,7)+'"></label>';
          const check = field.querySelector('[data-index]'), art = field.querySelector('[data-art]'), obj=field.querySelector('[data-obj]'), per = field.querySelector('[data-period]');
          const sync = () => {
            art.disabled = obj.disabled = !check.checked;
            per.disabled = !check.checked || !byId(arts,+art.value)?.opu_group;
            refresh();
          };
          if(decision.article_id)art.value=String(decision.article_id);
          if(decision.object_id)obj.value=String(decision.object_id);
          if(decision.article_id||decision.object_id) field.append('Подсказка по ранее внесённым операциям этого счёта. Проверьте.');
          fields.push({check,art,obj,item,decision,sync});
          art.onchange = obj.onchange = check.onchange = sync;sync();
        }
        actions.querySelector('[data-suggested]').onclick=()=>fields.forEach(f=>{f.check.checked=f.decision.status==='new'&&!!f.art.value&&!!f.obj.value;f.sync();});
        actions.querySelector('[data-new]').onclick=()=>fields.forEach(f=>{f.check.checked=f.decision.status==='new';f.sync();});
        save = document.createElement('button');
        save.className='btn primary';save.textContent=statement.items.length?'Сохранить выбранные операции':'Зарегистрировать выписку без движения';
        form.append(save); refresh();
        form.onsubmit = async event => {
          event.preventDefault();
          const entries = [...form.querySelectorAll('[data-index]:checked')].map(check=>{
            const f=check.closest('fieldset'), item=statement.items[+check.dataset.index], per=f.querySelector('[data-period]');
            return {op_date:item.date,period:!per.disabled && per.value?per.value+'-01':null,bank_key:item.key,confirmed_distinct:decisions[+check.dataset.index].status==='possible',amount:item.amount,article_id:+f.querySelector('[data-art]').value,object_id:+f.querySelector('[data-obj]').value,counterparty:item.counterparty,comment:paymentText("",bankDocument(item.comment),item.comment)};
          });
          if(save.disabled)return;
          if(entries.length<statement.items.length-decisions.filter(x=>x.status==='existing').length && !confirm('Будет внесена только выбранная часть выписки. Остальные строки останутся на проверке. Продолжить?'))return;
          save.disabled=selector.disabled=input.disabled=true;
          let added;
          const ok=await run(async()=>{added=await api.importStatement({acc:acc.id, bank:statement.account, span:statement.period, filename:file.name,n:statement.items.length,entries});});
          if(ok){closeModal();toast('Выписка зарегистрирована. Добавлено операций: '+added);}
          else {selector.disabled=!!binding.id;input.disabled=false;refresh();}
        };
      };
      if(binding.id){selector.value=binding.id;selector.onchange();}
    } catch(e){status.textContent=e.message;}
    finally{input.disabled=false;}
  };
}

function openChatImport(){
  const m=openModal('<h3>Импорт Telegram / скриншота</h3><p>Файл обрабатывается в браузере. Ни одна запись не сохраняется без выбора и проверки. Для JSON/HTML используйте одно и то же название чата.</p><label>Постоянное название чата (необязательно для Telegram)<input data-scope></label><label>Файл<input type="file" accept=".json,.html,.htm,.txt,.png,.jpg,.jpeg,.webp,.bmp" data-file></label><label>Счёт<select data-account>'+opt(sAccounts().filter(a=>a.active),null,a=>a.name+' · '+brName(a.branch_id),'Выберите счёт')+'</select></label><p data-status></p><div data-preview></div><div class="actions"><button class="btn" data-close>Закрыть</button></div>');
  const file=$('[data-file]',m),scope=$('[data-scope]',m),account=$('[data-account]',m),status=$('[data-status]',m),preview=$('[data-preview]',m);
  $('[data-close]',m).onclick=closeModal;
  let parsed=null;
  file.onchange=async()=>{parsed=null;preview.replaceChildren();if(!file.files[0])return;file.disabled=scope.disabled=true;status.textContent='Чтение файла…';
    try{parsed=await readChatFile(file.files[0],scope.value,x=>status.textContent='OCR: '+x);status.textContent='Строк для проверки: '+parsed.rows.length+' · Без чисел / заголовки: '+parsed.omitted;renderPreview();}
    catch(e){status.textContent=e.message;}finally{file.disabled=scope.disabled=false;}
  };
  account.onchange=renderPreview;
  function renderPreview(){
    preview.replaceChildren(); const acc=byId(S.accounts,+account.value);if(!parsed||!acc)return;
    const form=document.createElement('form'),fields=[];
    preview.append(form);
    const summary=document.createElement('p');form.append(summary);
    const bulk=document.createElement('fieldset');
    bulk.innerHTML='<legend>Общие реквизиты только для пропусков в выбранных строках</legend><label>Дата<input type="date" data-bulk-date></label><label>Направление<select data-bulk-kind><option value="">Не менять</option><option value="expense">Расход</option><option value="income">Приход</option></select></label><label>Объект<select data-bulk-object>'+opt(S.objects.filter(o=>o.active&&o.branch_id===acc.branch_id),null,undefined,'Не менять')+'</select></label><button type="button" class="btn" data-pick>Выбрать все строки на проверку</button> <button type="button" class="btn" data-fill>Заполнить пропуски в выбранных</button>';
    form.append(bulk);
    for(const row of parsed.rows){
      const f=document.createElement('fieldset');f.dataset.chatRow='';
      f.innerHTML='<legend>'+esc(row.source)+'</legend>';
      const exact=duplicateStatus(S.ops,S.articles,acc.id,row);
      if(exact==='existing'||exact==='conflict'){f.append(exact==='existing'?'Уже внесено; повтор исключён':'Источник уже внесён на другой счёт');form.append(f);continue;}
      f.innerHTML+='<label><input type="checkbox" data-use> Включить операцию</label><label>Дата<input type="date" data-date value="'+esc(row.date)+'"></label><label>Сумма, ₽<input type="text" inputmode="decimal" data-amount value="'+esc(row.amount)+'"></label><label>Направление<select data-kind><option value="">Выберите</option><option value="expense">Расход</option><option value="income">Приход</option></select></label><label>Статья<select data-art></select></label><label>Объект<select data-obj>'+opt(S.objects.filter(o=>o.active&&o.branch_id===acc.branch_id),null,undefined,'Выберите')+'</select></label><label>Контрагент<input data-counterparty></label><label>Назначение платежа<input data-purpose value="'+esc(row.source)+'"></label><label>Период ОПУ<input type="month" data-period></label><label data-warning hidden><input type="checkbox" data-distinct> Подтвердить отдельную операцию (совпадает дата, сумма и направление)</label>';
      form.append(f);
      const get=x=>$('[data-'+x+']',f);
      get('kind').value=row.kind;
      const bindArts=()=>{get('art').innerHTML=opt(activeArts().filter(a=>a.kind===get('kind').value),null,undefined,'Выберите');};
      bindArts();
      const v=()=>({...row,date:get('date').value,amount:parseAmount(get('amount').value),kind:get('kind').value});
      get('kind').onchange=bindArts;
      const fieldsRow={f,get,v};fields.push(fieldsRow);
      f.addEventListener('change',()=>refresh());f.addEventListener('input',()=>refresh());
    }
    const save=document.createElement('button');save.className='btn primary';save.textContent='Сохранить проверенные операции';form.append(save);
    function refresh(){
      let total=0,bad=0;
      const selected=fields.filter(x=>x.get('use').checked);
      for(const x of fields){
        const {get,v}=x, r=v(), chosen=get('use').checked;
        const possible=duplicateStatus(S.ops,S.articles,acc.id,r)==='possible'||selected.some(y=>y!==x&&y.v().date===r.date&&y.v().amount===r.amount&&y.v().kind===r.kind);
        get('warning').hidden=!possible;
        if(!possible)get('distinct').checked=false;
        if(chosen){
          total++;
          if(!r.date||!r.kind||!Number.isFinite(r.amount)||r.amount<=0||Math.abs(r.amount*100-Math.round(r.amount*100))>1e-6||!get('art').value||!get('obj').value||(possible&&!get('distinct').checked))bad++;
        }
      }
      summary.textContent='Выбрано: '+total+' · Требуют уточнения: '+bad+' · Не выбрано / уже внесено: '+(parsed.rows.length-total);
      save.disabled=!total||!!bad;
    }
    $('[data-pick]',bulk).onclick=()=>{fields.forEach(x=>x.get('use').checked=true);refresh();};
    $('[data-fill]',bulk).onclick=()=>{
      const d=$('[data-bulk-date]',bulk).value,k=$('[data-bulk-kind]',bulk).value,o=$('[data-bulk-object]',bulk).value;
      for(const {get} of fields.filter(x=>x.get('use').checked)){
        if(d&&!get('date').value)get('date').value=d;
        if(k&&!get('kind').value){get('kind').value=k;get('kind').dispatchEvent(new Event('change',{bubbles:true}));}
        if(o&&!get('obj').value)get('obj').value=o;
      }
      refresh();
    };
    refresh();
    form.onsubmit=async ev=>{
      ev.preventDefault();refresh();if(save.disabled)return;
      const entries=fields.filter(x=>x.get('use').checked).map(({get,v})=>{const r=v();return {chat_key:r.key,op_date:r.date,amount:r.amount,kind:r.kind,article_id:+get('art').value,object_id:+get('obj').value,counterparty:get('counterparty').value,comment:paymentText('','',get('purpose').value),period:get('period').value?get('period').value+'-01':null,confirmed_distinct:get('distinct').checked};});
      save.disabled=account.disabled=file.disabled=true;
      let added;const ok=await run(async()=>{added=await api.importChatRows({acc:acc.id,entries});});
      if(ok){closeModal();toast('Импорт чата: добавлено '+added);}
      else{account.disabled=file.disabled=false;refresh();}
    };
  }
}

async function openCrmExport(){
  const m=openModal('<h3>Выгрузка операций в CRM</h3><p>Используется прежний формат Excel. Отправка в CRM выполняется отдельно; после успешной загрузки отметьте её здесь. Повторное скачивание незавершённой выгрузки не означает повторную отправку. Старые операции не включаются автоматически.</p><div data-crm></div><div class="actions"><button class="btn" data-close>Закрыть</button></div>');
  $('[data-close]',m).onclick=closeModal;const box=$('[data-crm]',m);
  async function load(){
    box.textContent='Проверяю очередь…';
    try{
      const data=await api.crmExports(),b=data.pending;
      if(b){
        box.innerHTML='<p>Выгрузка №'+esc(b.id)+' · '+esc(b.payload.rows.length-1)+' операций. Ожидается подтверждение импорта в CRM.</p><div class="actions"><button class="btn" data-download>Скачать тот же Excel</button><button class="btn primary" data-complete>Импорт в CRM завершён</button></div><p data-result></p>';
        $('[data-download]',box).onclick=async()=>{try{const {rows,meta,name}=b.payload;await downloadXlsx('CRM_'+b.id+'.xlsx',name,meta,rows.map(r=>r.map(c=>c&&typeof c==='object'&&c.date?new Date(c.date+'T00:00:00'):c)));$('[data-result]',box).textContent='Excel скачан. Проверьте, не загружали ли вы его ранее в CRM.';}catch(e){$('[data-result]',box).textContent=e.message;}};
        $('[data-complete]',box).onclick=async()=>{if(!confirm('Подтвердите, что все операции этой выгрузки уже успешно внесены в CRM.'))return;try{await api.completeCrmExport(b.id);await load();}catch(e){$('[data-result]',box).textContent=e.message;}};
        return;
      }
      const used=new Set(data.items.map(x=>String(x.operation_id)));
      if(!S.f.month){box.textContent='Сначала выберите месяц в фильтре операций; повторное включение исторических данных недопустимо.';return;}
      const candidates=filteredOps().filter(o=>!!o.op_date&&!used.has(String(o.id)));
      if(candidates.length>1000){box.textContent='Уточните фильтр: не более 1000 операций за одну выгрузку.';return;}
      box.innerHTML='<p>Доступны к выбору: '+candidates.length+'. Существующие операции, которые уже были вручную импортированы в CRM до внедрения очереди, не выбирайте.</p><form>'+candidates.map(o=>'<label style="display:block"><input type="checkbox" value="'+o.id+'"> '+esc(fmtDate(o.op_date))+' · '+esc(accName(o.account_id))+' · '+esc(artName(o.article_id))+' · '+fmt(Number(o.amount))+' ₽ · '+esc(o.counterparty)+'</label>').join('')+'<button class="btn primary" type="submit" disabled>Сформировать выбранную выгрузку</button><p data-result></p></form>';
      const form=$('form',box),button=$('button',form);
      form.onchange=()=>button.disabled=!form.querySelector('input:checked');
      form.onsubmit=async ev=>{ev.preventDefault();const ids=[...form.querySelectorAll('input:checked')].map(x=>Number(x.value));if(!ids.length)return;button.disabled=true;
        const records=candidates.filter(o=>ids.includes(Number(o.id)));
        const rows=opsRows(records).map(r=>r.map(c=>c instanceof Date?{date:c.getFullYear()+'-'+String(c.getMonth()+1).padStart(2,'0')+'-'+String(c.getDate()).padStart(2,'0')}:c));
        try{await api.prepareCrmExport({ids,payload:{rows,meta:xlsMeta(),name:XLS_TABS.ops}});await load();}catch(e){$('[data-result]',box).textContent=e.message;button.disabled=false;}
      };
    }catch(e){box.textContent=e.message;}
  }
  await load();
}
