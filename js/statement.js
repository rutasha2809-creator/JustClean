import { loadLib } from './xls.js';
import {isTBankRows,parseTBankStatement} from './statement-tbank.js';

const money = v => Math.round(Number(String(v ?? '').replace(/\s/g, '').replace(',', '.')) * 100);
const compact = row => row.filter(v => v != null && v !== '');
export function parseStatement(rows) {
  if(isTBankRows(rows))return parseTBankStatement(rows);
  const find = label => rows.find(row => row.some(v => String(v).trim() === label));
  const title = rows.find(row => row.some(v => /ВЫПИСКА ОПЕРАЦИЙ ПО ЛИЦЕВОМУ СЧЕТУ/i.test(String(v))));
  const account = title?.join(' ').match(/\b\d{20}\b/)?.[0];
  const h = find('Дата проводки'), totals = find('Итого оборотов'), counts = find('Количество операций');
  if (!account || !h || !totals || !counts) throw Error('Ожидается полная выписка СберБизнес в формате XLSX.');
  const idx = label => h.findIndex(v => String(v).trim() === label);
  const sub = rows[rows.indexOf(h)+1];
  const items = [];
  for (const row of rows.slice(rows.indexOf(h)+2, rows.indexOf(counts))) {
    const raw = row[idx('Дата проводки')];
    if (raw == null || raw === '' || String(raw).startsWith('б/с')) continue;
    // Excel stores the bank’s local date and time as a serial number.
    const stamp = typeof raw === 'number' ? new Date(Math.round((raw-25569)*86400)*1000).toISOString().slice(0,19) : String(raw);
    const date = stamp.slice(0,10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error('Не распознана дата проводки.');
    const debit = money(row[idx('Сумма по дебету')]), credit = money(row[idx('Сумма по кредиту')]);
    if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit) || debit<0 || credit<0 || (!!debit === !!credit)) throw Error('Проверьте суммы по дебету и кредиту.');
    const party = String(row[sub.indexOf(debit ? 'Кредит' : 'Дебет')] ?? '').split(/\r?\n/);
    const doc = String(row[idx('№ документа')] ?? '');
    const comment = String(row[idx('Назначение платежа')] ?? '');
    const key = JSON.stringify([account,stamp,doc,debit,credit,party[0]]);
    items.push({date, key, amount:(debit+credit)/100, kind:debit?'expense':'income', counterparty:party.slice(2).join(' ') || party[0], comment});
  }
  const turnover = compact(totals).slice(1).map(money);
  for (const [i,kind] of ['expense','income'].entries()) {
    const sum = items.filter(x=>x.kind===kind).reduce((n,x)=>n+money(x.amount),0);
    if (sum !== turnover[i]) throw Error('Разобранные суммы не совпали с оборотами выписки.');
  }
  if (items.length !== Number(compact(counts).at(-1)) || new Set(items.map(x=>x.key)).size!==items.length) throw Error('Не удалось однозначно сверить все строки выписки.');
  const period = rows.find(row=>row.some(v=>/за период с/i.test(String(v))));
  return {account, period:compact(period || []).join(' ').replace(/\s+/g,' '), items};
}
export async function readStatement(file) {
  if (/\.pdf$/i.test(file.name)) return (await import('./statement-pdf.js')).readPdfStatement(file);
  if (!/\.xlsx$/i.test(file.name)) throw Error('Выберите XLSX СберБизнес/Т-Банка или PDF СберБизнес.');
  const XLSX = await loadLib();
  const book = XLSX.read(await file.arrayBuffer(), {type:'array',sheetRows:0});
  const sheet = book.Sheets[book.SheetNames[0]];
  // Some Sber exports declare A1:A1 even though the sheet contains hundreds of rows.
  const end = {r:0,c:0};
  for (const ref of Object.keys(sheet)) {
    if (!/^[A-Z]+\d+$/.test(ref)) continue;
    const cell = XLSX.utils.decode_cell(ref);
    end.r = Math.max(end.r,cell.r); end.c = Math.max(end.c,cell.c);
  }
  const range = {s:{r:0,c:0},e:end};
  return parseStatement(XLSX.utils.sheet_to_json(sheet, {range,header:1,raw:true,blankrows:false}));
}
