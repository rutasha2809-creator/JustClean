import test from 'node:test';
import assert from 'node:assert/strict';
import {bankKeyInfo,accountBinding,reviewStatement} from '../js/statement-review.js';
import {parsePdfPages} from '../js/statement-pdf.js';
const bank='40802800000000000001', other='40802800000000000002';
const acct={id:1,branch_id:1,active:true}, acct2={id:2,branch_id:2,active:true};
const arts=[{id:1,kind:'expense',active:true},{id:2,kind:'income',active:true},{id:3,kind:'expense',active:true}];
const objects=[{id:11,branch_id:1,active:true},{id:12,branch_id:1,active:true},{id:13,branch_id:2,active:true}];
const key=(stamp='2026-12-10T00:00:00',doc='7',b=bank)=>JSON.stringify([b,stamp,doc,15000,0,'1234567890']);
const item={date:'2026-12-10',amount:150,kind:'expense',key:key(),counterparty:'ООО Тест'};
const row={account_id:1,branch_id:1,op_date:'2026-12-10',amount:150,article_id:1,object_id:11,counterparty:'ООО Тест'};
const review=(ops)=>reviewStatement({items:[item]},acct,ops,arts,objects)[0];
test('exact keys and bank accounts',()=>{assert.equal(bankKeyInfo(key()).account,bank);assert.equal(bankKeyInfo('invalid'),null);assert.equal(review([{...row,bank_key:key()}]).status,'existing');assert.equal(review([{...row,account_id:2,bank_key:key()}]).status,'conflict');});
test('same-day PDF/XLS fingerprint is a possible duplicate, not silently deleted',()=>{assert.equal(review([{...row,bank_key:key('2026-12-10T10:27:00')}]).status,'possible');});
test('a different known bank document with the same amount is a distinct transaction',()=>{assert.equal(review([{...row,bank_key:key('2026-12-10T10:27:00','8')}]).status,'new');});
test('manual rows are flagged before import',()=>{assert.equal(review([row]).status,'possible');});
test('account binding covers periods including empty statements and checks branch',()=>{assert.deepEqual(accountBinding(bank,[{account_id:1}],[],[acct,acct2]),{id:'1'});assert.ok(accountBinding(bank,[{account_id:1},{account_id:2}],[],[acct,acct2]).error);assert.ok(accountBinding(bank,[{account_id:2}],[],[acct]).error);assert.deepEqual(accountBinding(bank,[],[{...row,bank_key:key('2026-12-10T10:00:00','7',other)}],[acct]),{id:null});});
test('only the same account and direction can suggest a category and object',()=>{assert.deepEqual(review([{...row,op_date:'2026-12-09',counterparty:' ООО  Тест '},{...row,op_date:'2026-12-08',account_id:2,branch_id:2,article_id:3,object_id:13}]),{status:'new',article_id:1,object_id:11});});
test('contradictory past examples leave choices unresolved',()=>{assert.deepEqual(review([{...row,op_date:'2026-12-09'},{...row,op_date:'2026-12-08',article_id:3,object_id:12}]),{status:'new',article_id:null,object_id:null});});
test('non-statement PDF and missing control totals fail closed',()=>{assert.throws(()=>parsePdfPages([{items:[{x:10,y:10,text:'Справка по операции'}],ys:[],width:842,height:595}]),/полная выписка/);});


import {parseTBankStatement} from '../js/statement-tbank.js';
const tfixture=()=>[
 ['Выписка по счёту №',bank],['Входящий остаток',100],['Исходящий остаток',250],['Обороты по дебету',50],['Обороты по кредиту',200],
 ['Номер счёта','Тип операции','Дата проведения','Номер документа','Валюта операции','Сумма в валюте счёта','Валюта счёта','Назначение платежа','Счет контрагента','Наименование контрагента','Дебет','Кредит','Счет плательщика','Счет получателя'],
 [bank,'Кредит','10.12.2026','1',643,200,643,'выручка',other,'клиент',0,200,other,bank],
 [bank,'Дебет','11.12.2026','2',643,50,643,'комиссия',other,'банк',50,0,bank,other]
];
test('Т-Банк: валидные суммы, дата, остаток, направления',()=>{let x=parseTBankStatement(tfixture());assert.equal(x.items.length,2);assert.equal(x.items[0].date,'2026-12-10');assert.equal(x.items[1].amount,50);});
test('Т-Банк: несходящийся остаток или оборот блокирует импорт',()=>{let rows=tfixture();rows[2][1]=251;assert.throws(()=>parseTBankStatement(rows),/остаток/);rows=tfixture();rows[6][5]=201;assert.throws(()=>parseTBankStatement(rows),/сумма/);});
test('Т-Банк: неверный счёт/валюта и задвоение блокируют импорт',()=>{const rows=tfixture();rows[6][4]=840;assert.throws(()=>parseTBankStatement(rows),/валюта/);const dup=tfixture();dup[4][1]=400;dup[2][1]=450;dup.push([...dup[6]]);assert.throws(()=>parseTBankStatement(dup),/уникальность/);});
