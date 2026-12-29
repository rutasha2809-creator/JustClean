import test from 'node:test';
import assert from 'node:assert/strict';

test('Собственник получает только сводные данные и четыре отчёта', async () => {
  const elements = new Map(), nav = [];
  const el = key => {
    if (!elements.has(key)) elements.set(key, {});
    return elements.get(key);
  };
  const doc = {
    querySelector: el,
    querySelectorAll: key => key === 'nav [data-tab]' ? nav : []
  };
  const data = {
    branches: [1,2,3].map(id=>({id, name:id === 1 ? 'Основной' : 'Филиал '+id, active:true})),
    owners: [{branch_id:1,active:true,name:'Тест',share:50},{branch_id:2,active:true,name:'Андрей',share:50},{branch_id:2,active:true,name:'Сергей',share:50}],
    articles: [{id:1,name:'Оплата',opu_group:'Выручка',kind:'income'}],
    ops: [{branch_id:1,article_id:1,object_id:1,period:'2026-11-01',amount:375},{branch_id:2,article_id:1,object_id:2,period:'2026-12-01',amount:271123.85}],
    objects: [{id:1,name:'Объект',branch_id:1},{id:2,name:'Все объекты',branch_id:2,is_common:true}],cash:[]
  };
  let loaded = 0, raw = 0;
  globalThis.document = doc;
  globalThis.location = {search:'',hash:''};
  globalThis.window = {__API__:{
    session: async()=>({email:'owner@example.org'}),
    register: async()=>'owner',
    ownerReports: async()=>{loaded++;return data;},
    ownerTaxReserves: async()=>[{branch_id:2,period:'2026-12',amount:41005}],
    load: async()=>{raw++;throw Error('raw');}
  }};
  for(const tab of ['own','cons','opu','prof','ops','cal','ref']) nav.push({dataset:{tab}});
  await import('../js/app.js');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(loaded,1);
  assert.equal(raw,0);
  const change = (selector, value) => el(selector).onchange({target:{value}});
  change('#owner-object', '1');
  change('#owner-branch', '2');
  assert.match(el('#app').innerHTML, /<h3>Филиал 2 ·/);
  change('#owner-from','2026-11');change('#owner-to','2026-12');
  assert.match(el('#app').innerHTML,/Резерв УСН \(предварительно\)/);
  assert.match(el('#app').innerHTML,/По доле после резерва УСН/);
  assert.ok(el('#app').innerHTML.includes((230118.85).toLocaleString('ru-RU',{maximumFractionDigits:2})));
  assert.doesNotMatch(el('#app').innerHTML, /<h3>(Основной|Филиал 3) ·|Мценск/i);
  const options = el('#app').innerHTML.match(/id="owner-object">([^]*?)<\/select>/)[1];
  assert.doesNotMatch(options, /value="1"/);
  change('#branch-sel', '1');
  assert.match(el('#app').innerHTML, /id="owner-branch">[^]*?value="1" selected/);
  assert.match(el('#app').innerHTML, /<h3>Основной ·/);
  assert.match(el('#app').innerHTML, /Без Мценска\. Расчёт/);
  change('#owner-branch', '');
  assert.doesNotMatch(el('#app').innerHTML, /Мценск/i);
  for (const branch of data.branches) assert.ok(el('#app').innerHTML.includes('<h3>'+branch.name+' ·'));
  for (const link of nav) {
    link.onclick();
    const html = el('#app').innerHTML;
    assert.doesNotMatch(html,/data-tab="(ops|cal|ref)"|id="xls"|data-edit|data-role|data-del/);
    for(const key of ['own','cons','opu','prof']) assert.ok(html.includes('data-tab="'+key+'"'));
    assert.ok(html.includes('Филиал 3'));
    assert.ok(html.includes('собственник'));
    assert.doesNotMatch(html,/NaN|undefined/);
  }
});
