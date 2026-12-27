// T-Bank XLSX, verified against the account statement export. Whole-statement balance control.
const money=v=>{
  const x=String(v??'').trim().replace(/\s/g,'').replace(',','.');
  if(!/^-?\d+(?:\.\d{1,2})?$/.test(x))throw Error('Не распознана сумма выписки Т-Банка.');
  const n=Math.round(Number(x)*100);
  if(!Number.isSafeInteger(n))throw Error('Сумма Т-Банка вне допустимого диапазона.');
  return n;
};
const norm=x=>String(x??'').trim();
function dateStamp(v){
  let s=typeof v==='number'?new Date(Math.round((v-25569)*86400)*1000).toISOString().slice(0,19):norm(v);
  const a=s.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}:\d{2}(?::\d{2})?))?$/);
  if(a)s=a[3]+'-'+a[2]+'-'+a[1]+'T'+(a[4]?(a[4].length===5?a[4]+':00':a[4]):'00:00:00');
  else s=s.replace(' ','T');
  if(/^\d{4}-\d{2}-\d{2}$/.test(s))s+='T00:00:00';
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(s)|| !Number.isFinite(Date.parse(s+'Z')) || new Date(s+'Z').toISOString().slice(0,19)!==s)throw Error('Не распознана дата Т-Банка.');
  return s;
}
export function isTBankRows(rows){return rows.some(r=>norm(r[0])==='Выписка по счёту №'&&/^\d{20}$/.test(norm(r[1])));}
export function parseTBankStatement(rows){
  const field=name=>{const m=rows.filter(r=>norm(r[0])===name);if(m.length!==1)throw Error('Нет однозначного поля «'+name+'» в выписке Т-Банка.');return m[0][1];};
  const account=norm(field('Выписка по счёту №'));
  if(!/^\d{20}$/.test(account))throw Error('Не распознан номер счёта Т-Банка.');
  const opening=money(field('Входящий остаток')),closing=money(field('Исходящий остаток')),debits=money(field('Обороты по дебету')),credits=money(field('Обороты по кредиту'));
  if(debits<0||credits<0||opening+credits-debits!==closing)throw Error('Контрольный остаток Т-Банка не сходится.');
  const hi=rows.findIndex(r=>r.map(norm).includes('Номер счёта')&&r.map(norm).includes('Дата проведения'));
  if(hi<0)throw Error('Не распознаны заголовки таблицы Т-Банка.');
  const h=rows[hi].map(norm), col=name=>{const idx=h.indexOf(name);if(idx<0||h.lastIndexOf(name)!==idx)throw Error('Нет однозначной колонки «'+name+'».');return idx;};
  const labels=['Номер счёта','Тип операции','Дата проведения','Номер документа','Валюта операции','Сумма в валюте счёта','Валюта счёта','Назначение платежа','Счет контрагента','Наименование контрагента','Дебет','Кредит','Счет плательщика','Счет получателя'];
  const idx=Object.fromEntries(labels.map(n=>[n,col(n)]));
  const items=[];
  for(const row of rows.slice(hi+1)){
    if(!row.some(x=>norm(x)))continue;
    const get=n=>norm(row[idx[n]]);
    if(get('Номер счёта')!==account||get('Валюта операции')!=='643'||get('Валюта счёта')!=='643')throw Error('Чужой счёт или валюта в строке Т-Банка.');
    const debit=money(get('Дебет')),credit=money(get('Кредит')),amount=money(get('Сумма в валюте счёта'));
    if(debit<0||credit<0||(!debit===!credit)||debit+credit!==amount||get('Тип операции')!==(debit?'Дебет':'Кредит'))throw Error('Направление/сумма строки Т-Банка не совпадает.');
    if(get(debit?'Счет плательщика':'Счет получателя')!==account)throw Error('Счёт в платёжных реквизитах Т-Банка не совпадает.');
    const stamp=dateStamp(row[idx['Дата проведения']]),doc=get('Номер документа'),party=get('Счет контрагента');
    if(!doc||!party)throw Error('Нет номера документа или счёта контрагента Т-Банка.');
    items.push({date:stamp.slice(0,10),key:JSON.stringify([account,stamp,doc,debit,credit,party]),amount:amount/100,kind:debit?'expense':'income',counterparty:get('Наименование контрагента')||party,comment:get('Назначение платежа'),source:'Т-Банк'});
  }
  if(!items.length)throw Error('В Т-Банке нет операций и нет явного периода. Уточните даты выписки.');
  const sum=k=>items.filter(x=>x.kind===k).reduce((a,x)=>a+Math.round(x.amount*100),0);
  if(sum('expense')!==debits||sum('income')!==credits||new Set(items.map(x=>x.key)).size!==items.length)throw Error('Обороты или уникальность строк Т-Банка не прошли сверку.');
  const dates=items.map(x=>x.date).sort();
  return {account,period:'Т-Банк: движения с '+dates[0]+' по '+dates.at(-1),items};
}

