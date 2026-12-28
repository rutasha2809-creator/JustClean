import {test} from 'node:test';
import assert from 'node:assert/strict';
import {amountHint,dateOf,makeRows,jsonMessages,duplicateStatus} from '../js/chat-import.js';
test('valid dates, no invented amount with multiple numbers',()=>{
  assert.equal(dateOf('31.02.2027'),'');assert.equal(dateOf('26.12.2026 10:00'),'2026-12-26');
  assert.deepEqual(amountHint('Отзывы 10 850'),{amount:10850,kind:''});
  assert.deepEqual(amountHint('Отзывы 6600 19800'),{amount:'',kind:''});
  assert.deepEqual(amountHint('26.12.2026 расход -1 050,50 руб.'),{amount:1050.5,kind:'expense'});
});
test('Telegram entities, unique line keys and overlapping JSON exports',async()=>{
  const text=JSON.stringify({name:'Test',messages:[{type:'service',id:1,text:'service 500'},{type:'message',id:2,date:'2026-12-25T10:00:00',text:['+500', {type:'bold',text:' руб.'},'\nОтзывы 700']}]});
  const data=jsonMessages(text),a=await makeRows(data.messages,data.scope),b=await makeRows(data.messages,data.scope);
  assert.equal(a.rows.length,2);assert.equal(a.rows[0].key,b.rows[0].key);assert.notEqual(a.rows[0].key,a.rows[1].key);assert.equal(a.rows[0].date,'2026-12-25');assert.equal(a.rows[0].amount,500);
});
test('exact and possible duplicates, different account conflict',()=>{
 const row={key:'x',date:'2026-12-01',amount:150,kind:'expense'},op={chat_key:'x',account_id:1,op_date:row.date,amount:150,article_id:11},arts=[{id:11,kind:'expense'}];
 assert.equal(duplicateStatus([op],arts,1,row),'existing');assert.equal(duplicateStatus([op],arts,2,row),'conflict');assert.equal(duplicateStatus([{...op,chat_key:null}],arts,1,row),'possible');
});

test('real screenshot dotted thousands and ambiguous tokens',()=>{
  assert.deepEqual(amountHint('30.000'),{amount:30000,kind:''});
  assert.deepEqual(amountHint('дополнительным сотрудницам 22.000'),{amount:22000,kind:''});
  assert.deepEqual(amountHint('17.01.2026 -38.620 с ООО'),{amount:38620,kind:'expense'});
  assert.deepEqual(amountHint('1.234.567,89'),{amount:1234567.89,kind:''});
  for(const line of ['+2 сотрудника 11.000','Старый долг 15.000+ 10.000','6600 19800','10.0000','3 участника','Закреплённое сообщение #5'])assert.deepEqual(amountHint(line),{amount:'',kind:''});
  assert.equal(dateOf('31.12.1025'),'');
});
test('OCR dates are not inherited from unrelated screenshot lines',async()=>{
  const r=await makeRows([{id:'image',text:'Отчет 17.01.2026 -38.620\n25.000\n11.000 за 31.12.1025'}],'file:test',{propagateDates:false});
  assert.deepEqual(r.rows.map(x=>[x.date,x.amount]),[['2026-01-17',38620],['',25000],['',11000]]);
});
