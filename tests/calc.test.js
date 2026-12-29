import test from 'node:test';
import assert from 'node:assert/strict';
import { ddsReport, opuReport, profitability, expandPlanned, forecast, balanceAt, checks, internalImbalance, monthList, payCalendar, usnReservePeriod, usnReserves } from '../js/calc.js';

const arts = [
  { id: 1, name: 'Выручка', kind: 'income', dds_section: 'operating', opu_group: 'Выручка', sort: 1 },
  { id: 2, name: 'ЗП клининг', kind: 'expense', dds_section: 'operating', opu_group: 'Прямые расходы', sort: 2 },
  { id: 3, name: 'Аренда', kind: 'expense', dds_section: 'operating', opu_group: 'Административные', sort: 3 },
  { id: 4, name: 'Дивиденды', kind: 'expense', dds_section: 'financing', opu_group: null, sort: 4 },
  { id: 5, name: 'Перем. приход', kind: 'income', dds_section: 'internal', opu_group: null, sort: 5 },
  { id: 6, name: 'Перем. расход', kind: 'expense', dds_section: 'internal', opu_group: null, sort: 6 },
];
const objects = [{ id: 1, name: 'Лесная' }, { id: 2, name: 'Борк' }, { id: 9, name: 'Все объекты', is_common: true }];
const accounts = [{ id: 1, name: 'ИП', opening_balance: 1000, opening_date: '2026-01-01', active: true }, { id: 2, name: 'ООО', opening_balance: 500, opening_date: '2026-01-01', active: true }];

test('Начисления закрывают только связанные платежи на полную сумму', () => {
  const p = {id:11, branch_id:1, object_id:1, article_id:2, op_date:'2026-11-10', amount:50};
  const q = {...p, id:12, amount:18};
  const a = {...p, id:13, op_date:null, period:'2026-08-01', amount:34, comment:'(проводки 11 и 12)'};
  const b = {...a, id:14, period:'2026-09-01'};
  assert.deepEqual(checks([p,q,a,b], arts), []);
  for (const change of [{amount:33.99},{object_id:2},{branch_id:2},{article_id:3},{comment:''}])
    assert.equal(checks([p,q,a,{...b,...change}], arts).length, 2);
  assert.equal(checks([p,q,a,b,b], arts).length, 2);
  assert.deepEqual(checks([p,{...a,comment:'(операция 11)',amount:50}], arts), []);
});

test('Возврат требует однозначной пары с верными реквизитами и суммой', () => {
  const p = {id:15, branch_id:1, object_id:1, account_id:2, article_id:2, op_date:'2026-12-01', amount:15, comment:'п/п №187. Возврат 02.12'};
  const r = {...p, id:16, article_id:1, op_date:'2026-12-02', comment:'Возврат платежа по п/п №187 от 01.12.2026'};
  assert.deepEqual(checks([p,r], arts), []);
  for (const change of [{amount:14.99},{account_id:1},{branch_id:2},{comment:'Возврат по п/п №18 от 01.12.2026'}])
    assert.equal(checks([p,{...r,...change}], arts).length, 2);
  assert.equal(checks([p,r,{...r,id:17}], arts).length, 3);
  assert.equal(checks([p], arts).length, 1);
});
let n = 0;
const op = (o) => ({ id: ++n, op_date: null, account_id: null, period: null, ...o });
const ops = [
  op({ op_date: '2026-01-10', account_id: 1, article_id: 1, object_id: 1, period: '2026-01-01', amount: 1000 }),
  op({ op_date: '2026-02-05', account_id: 1, article_id: 1, object_id: 1, period: '2026-01-01', amount: 200 }),   // оплата января в феврале
  op({ op_date: '2026-01-12', account_id: 1, article_id: 1, object_id: 2, period: '2026-01-01', amount: 600 }),
  op({ period: '2026-01-01', article_id: 1, object_id: 2, amount: 300 }),                                         // начисление без оплаты
  op({ op_date: '2026-01-15', account_id: 1, article_id: 2, object_id: 1, period: '2026-01-01', amount: 400 }),
  op({ op_date: '2026-01-20', account_id: 2, article_id: 3, object_id: 9, period: '2026-01-01', amount: 100 }),
  op({ op_date: '2026-01-25', account_id: 2, article_id: 4, object_id: 9, amount: 50 }),                           // дивиденды: только ДДС
  op({ op_date: '2026-01-28', account_id: 1, article_id: 6, object_id: 9, amount: 70 }),                           // перемещение ИП -> ООО
  op({ op_date: '2026-01-28', account_id: 2, article_id: 5, object_id: 9, amount: 70 }),
];
const base = { ops, arts, objects, accounts, from: '2026-01', to: '2026-02' };
const row = (rep, label) => rep.rows.find(r => r.label === label);

test('monthList', () => assert.deepEqual(monthList('2025-11', '2026-02'), ['2025-11', '2025-12', '2026-01', '2026-02']));

test('ДДС по месяцам: оплаты по дате, начисление без оплаты не попадает, перемещения не в потоке', () => {
  const r = ddsReport(base);
  assert.equal(row(r, 'Выручка').vals['2026-01'], 1600);
  assert.equal(row(r, 'Выручка').vals['2026-02'], 200);
  assert.equal(row(r, 'Выручка').total, 1800);            // 300 начисления нет
  assert.equal(row(r, 'Аренда').total, 100);
  assert.equal(row(r, 'Дивиденды').total, 50);
  assert.ok(!r.rows.some(x => x.label.startsWith('Перем')));
  assert.equal(row(r, 'Денежный результат работы бизнеса').vals['2026-01'], 1600 - 400 - 100);
  assert.ok(!r.rows.some(x => /Чистый денежный поток|Сальдо:/.test(x.label)));
});

test('ДДС остатки: начало, конец, по счетам; перемещения не меняют итог', () => {
  const r = ddsReport(base);
  const open = row(r, 'Остаток на начало'), close = row(r, 'Остаток на конец');
  assert.equal(open.vals['2026-01'], 1500);
  assert.equal(close.vals['2026-01'], 1500 + 1600 - 400 - 100 - 50);
  assert.equal(open.vals['2026-02'], close.vals['2026-01']);
  assert.equal(close.vals['2026-02'], 1500 + 1800 - 550);
  const byName = Object.fromEntries(r.balances.map(b => [b.name, b.value]));
  assert.equal(byName['ИП'] + byName['ООО'], close.vals['2026-02']);
  assert.equal(byName['ИП'], 1000 + 1800 - 400 - 70);
  assert.equal(byName['ООО'], 500 - 100 - 50 + 70);
});

test('ДДС по объекту: без остатков, только его операции', () => {
  const r = ddsReport({ ...base, objectId: 1 });
  assert.equal(row(r, 'Выручка').total, 1200);
  assert.equal(row(r, 'Аренда'), undefined);
  assert.equal(row(r, 'Остаток на начало'), undefined);
});

test('ДДС по объектам: колонки объектов', () => {
  const r = ddsReport({ ...base, mode: 'objects' });
  assert.deepEqual(r.colLabels, ['Лесная', 'Борк', 'Все объекты']);
  assert.equal(row(r, 'Выручка').vals['1'], 1200);
  assert.equal(row(r, 'Выручка').vals['2'], 600);
});

test('ОПУ: по периоду, включает начисление, исключает дивиденды и перемещения', () => {
  const r = opuReport(base);
  assert.equal(row(r, 'Выручка').vals['2026-01'], 2100);   // 1000+200+600+300
  assert.equal(row(r, 'Выручка').vals['2026-02'], 0);
  assert.equal(row(r, 'Маржинальная прибыль').vals['2026-01'], 1700);
  assert.equal(row(r, 'Операционная прибыль').vals['2026-01'], 1600);
  assert.equal(row(r, 'Чистая прибыль').total, 1600);
  assert.equal(row(r, 'Чистая прибыль, % от выручки').total, 76.19);
  assert.ok(!r.rows.some(x => x.label === 'Дивиденды'));
});

test('ОПУ по объекту и по объектам', () => {
  const o1 = opuReport({ ...base, objectId: 1 });
  assert.equal(row(o1, 'Чистая прибыль').total, 1200 - 400);
  const by = opuReport({ ...base, mode: 'objects' });
  assert.equal(row(by, 'Выручка').vals['2'], 900);
  assert.equal(row(by, 'Чистая прибыль').vals['9'], -100);
});

test('Рентабельность по объектам, общие расходы отдельно, итог сходится с ОПУ', () => {
  const p = profitability(base);
  const l = p.rows.find(r => r.name === 'Лесная'), b = p.rows.find(r => r.name === 'Борк');
  assert.equal(l.revenue, 1200); assert.equal(l.direct, 400); assert.equal(l.profit, 800); assert.equal(l.rentab, 66.67);
  assert.equal(b.revenue, 900); assert.equal(b.profit, 900); assert.equal(b.rentab, 100);
  assert.equal(p.common.expenses, 100);
  for (const key of ['margin','profit','rentab']) assert.ok(!(key in p.common));
  assert.equal(p.subtotal.profit, 1700);
  assert.equal(p.subtotal.profit - p.common.expenses, p.total.profit);
  assert.equal(p.total.profit, 1600);
  assert.equal(p.total.profit, row(opuReport(base), 'Чистая прибыль').total);
});

test('Баланс на дату и контроль перемещений', () => {
  assert.equal(balanceAt('2026-01-01', accounts, ops, arts), 1500);
  assert.equal(balanceAt('2026-01-11', accounts, ops, arts), 2500);
  assert.equal(internalImbalance(ops, arts), 0);
  assert.equal(internalImbalance(ops.slice(0, -1), arts), -70);
});

test('Контроль данных', () => {
  const bad = [op({ op_date: '2026-03-01', account_id: 1, article_id: 1, object_id: 1, amount: 5 }), op({ op_date: '2026-03-01', account_id: 1, article_id: 4, object_id: 1, period: '2026-03-01', amount: 5 })];
  const c = checks(bad, arts);
  assert.equal(c.length, 2);
  assert.equal(checks(ops, arts).length, 0);
});

test('Календарь: ежемесячный платёж, конец месяца, until, выполненные даты', () => {
  const planned = [
    { id: 1, plan_date: '2026-01-31', article_id: 3, recurrence: 'monthly', until: '2026-04-30', done_dates: ['2026-02-28'], amount: 100 },
    { id: 2, plan_date: '2026-03-05', article_id: 1, recurrence: 'none', done_dates: [], amount: 1000 },
  ];
  const occ = expandPlanned(planned, '2026-01-15', '2026-06-30');
  assert.deepEqual(occ.map(o => o.date), ['2026-01-31', '2026-03-05', '2026-03-31', '2026-04-30']);
  const f = forecast(500, occ, arts);
  assert.deepEqual(f.map(x => x.balance), [400, 1400, 1300, 1200]);
});

test('рентабельность: общие расходы нескольких филиалов суммируются', () => {
  const objs = [{ id: 1, name: 'Все объекты', is_common: true }, { id: 2, name: 'Все объекты', is_common: true }, { id: 3, name: 'Заказ', is_common: false }];
  const ops = [
    { article_id: 1, object_id: 3, period: '2026-11-01', amount: 1000 },
    { article_id: 3, object_id: 1, period: '2026-11-01', amount: 100 },
    { article_id: 3, object_id: 2, period: '2026-11-01', amount: 50 },
  ];
  const r = profitability({ ops, arts, objects: objs, from: '2026-11', to: '2026-11' });
  assert.equal(r.common.other, 150); assert.equal(r.total.profit, 850);
});

test('рентабельность: административные, коммерческие, агентские и налоги отдельно', () => {
  const A = [
    { id: 1, name: 'Выручка', kind: 'income', dds_section: 'operating', opu_group: 'Выручка', sort: 1 },
    { id: 2, name: 'ЗП клининг', kind: 'expense', dds_section: 'operating', opu_group: 'Прямые расходы', sort: 2 },
    { id: 3, name: 'Аренда', kind: 'expense', dds_section: 'operating', opu_group: 'Административные', sort: 3 },
    { id: 7, name: 'Агентские и процент менеджера', kind: 'expense', dds_section: 'operating', opu_group: 'Коммерческие и агентские', sort: 70 },
    { id: 8, name: 'Реклама и привлечение', kind: 'expense', dds_section: 'operating', opu_group: 'Коммерческие и агентские', sort: 80 },
    { id: 9, name: 'Агентские 2', kind: 'expense', dds_section: 'operating', opu_group: 'Агентские', sort: 81 },
    { id: 10, name: 'Реклама 2', kind: 'expense', dds_section: 'operating', opu_group: 'Коммерческие', sort: 82 },
    { id: 14, name: 'Налоги', kind: 'expense', dds_section: 'operating', opu_group: 'Налоги', sort: 140 },
    { id: 39, name: 'Возврат налогов', kind: 'income', dds_section: 'operating', opu_group: 'Прочие доходы и расходы', sort: 150 },
  ];
  const objs = [{ id: 1, name: 'Все объекты', is_common: true }, { id: 3, name: 'Заказ', is_common: false }];
  const P = '2026-11-01', op = (article_id, object_id, amount) => ({ article_id, object_id, period: P, amount });
  const ops = [op(1, 3, 1000), op(2, 3, 300), op(3, 3, 50), op(7, 3, 40), op(8, 3, 30), op(9, 3, 4), op(10, 3, 3), op(14, 3, 60), op(39, 3, 10), op(3, 1, 100)];
  const r = profitability({ ops, arts: A, objects: objs, from: '2026-11', to: '2026-11' });
  const z = r.rows[0];
  assert.deepEqual([z.revenue, z.direct, z.margin, z.adm, z.com, z.agent, z.tax], [1000, 300, 700, 50, 33, 44, 50]);
  assert.equal(z.other, 177); assert.equal(z.profit, 523); assert.equal(z.rentab, 52.3);
  assert.equal(r.common.adm, 100); assert.equal(r.total.profit, 423); assert.equal(r.total.agent, 44);
  const o = opuReport({ ops, arts: A, objects: objs, from: '2026-11', to: '2026-11' });
  const g = o.rows.filter(x => x.type === 'group').map(x => [x.label, x.total]);
  assert.deepEqual(g.find(x => x[0] === 'Коммерческие'), ['Коммерческие', 33]);
  assert.deepEqual(g.find(x => x[0] === 'Агентские'), ['Агентские', 44]);
  assert.ok(!g.some(x => x[0] === 'Коммерческие и агентские'));
  assert.equal(o.rows.find(x => x.label === 'Чистая прибыль').total, 423);
});

test('платёжный календарь: прошлое по факту, будущее по плану, просроченное на сегодня', () => {
  const A = [
    { id: 1, name: 'Выручка', kind: 'income', dds_section: 'operating', opu_group: 'Выручка', sort: 1 },
    { id: 2, name: 'ЗП', kind: 'expense', dds_section: 'operating', opu_group: 'Прямые расходы', sort: 2 },
    { id: 5, name: 'Перем. приход', kind: 'income', dds_section: 'internal', opu_group: null, sort: 5 },
    { id: 6, name: 'Перем. расход', kind: 'expense', dds_section: 'internal', opu_group: null, sort: 6 },
  ];
  const accs = [{ id: 1, name: 'ИП', opening_balance: 1000, opening_date: '2026-01-01', active: true }, { id: 2, name: 'ООО', opening_balance: 0, opening_date: '2026-01-01', active: true }];
  const objs = [{ id: 3, name: 'Заказ' }, { id: 4, name: 'Другой' }];
  const ops = [
    { id: 1, op_date: '2026-10-05', account_id: 1, article_id: 1, object_id: 3, amount: 500 },
    { id: 2, op_date: '2026-11-03', account_id: 1, article_id: 2, object_id: 3, amount: 200 },
    { id: 3, op_date: '2026-11-04', account_id: 1, article_id: 6, object_id: 3, amount: 100 },
    { id: 4, op_date: '2026-11-04', account_id: 2, article_id: 5, object_id: 3, amount: 100 },
  ];
  const planned = [
    { id: 10, plan_date: '2026-11-10', article_id: 2, object_id: 3, account_id: 1, amount: 50, recurrence: 'none', done_dates: [] },        // просрочен -> на сегодня
    { id: 11, plan_date: '2026-11-20', article_id: 1, object_id: 4, account_id: null, amount: 300, recurrence: 'monthly', done_dates: [] }, // без счёта
  ];
  const d = payCalendar({ ops, planned, arts: A, objects: objs, accounts: accs, from: '2026-10', to: '2026-12', today: '2026-11-17' });
  assert.deepEqual(d.status, { '2026-10': 'факт', '2026-11': 'факт + план', '2026-12': 'план' });
  const row = l => d.rows.find(r => r.label === l);
  assert.deepEqual(row('Остаток на начало').vals, { '2026-10': 1000, '2026-11': 1500, '2026-12': 1550 });
  assert.deepEqual(row('Остаток на конец').vals, { '2026-10': 1500, '2026-11': 1550, '2026-12': 1850 });
  assert.equal(d.todayBalance, 1300); assert.equal(d.closing, 1850);
  assert.ok(!d.items.some(i => i.article_id === 5 || i.article_id === 6), 'перемещения не показываются');
  const over = d.items.find(i => i.plan_id === 10);
  assert.equal(over.date, '2026-11-17'); assert.equal(over.overdue, true); assert.equal(over.plan_date_orig, '2026-11-10');
  assert.deepEqual(d.items.map(i => [i.kind, i.date, i.balance]), [['fact', '2026-10-05', 1500], ['fact', '2026-11-03', 1300], ['plan', '2026-11-17', 1250], ['plan', '2026-11-20', 1550], ['plan', '2026-12-20', 1850]]);
  assert.equal(d.minPlan.balance, 1250);
  // отбор по объекту: без остатков
  const o = payCalendar({ ops, planned, arts: A, objects: objs, accounts: accs, from: '2026-10', to: '2026-12', today: '2026-11-17', objectId: 4 });
  assert.equal(o.withBalance, false); assert.ok(!o.rows.some(r => r.type === 'metric'));
  assert.deepEqual(o.items.map(i => i.balance), [300, 600]);
  // отмеченная оплата не попадает в план
  planned[1].done_dates = ['2026-11-20'];
  const p = payCalendar({ ops, planned, arts: A, objects: objs, accounts: accs, from: '2026-11', to: '2026-12', today: '2026-11-17' });
  assert.equal(p.items.filter(i => i.plan_id === 11).length, 1);
});

test('платёжный календарь: счёт «не учитывать» исключается вместе с операциями и платежами', () => {
  const A = [{ id: 1, name: 'Выручка', kind: 'income', dds_section: 'operating', opu_group: 'Выручка', sort: 1 }, { id: 2, name: 'ЗП', kind: 'expense', dds_section: 'operating', opu_group: 'Прямые расходы', sort: 2 }];
  const accs = [{ id: 1, name: 'ИП', opening_balance: 100, opening_date: '2026-01-01' }, { id: 11, name: 'Мценск', opening_balance: 0, opening_date: '2026-01-01', in_calendar: false }];
  const ops = [{ op_date: '2026-11-02', account_id: 11, article_id: 1, object_id: 3, amount: 2000 }, { op_date: '2026-11-03', account_id: 1, article_id: 2, object_id: 3, amount: 30 }];
  const planned = [{ id: 1, plan_date: '2026-11-20', article_id: 2, object_id: 3, account_id: 11, amount: 5, recurrence: 'none', done_dates: [] }, { id: 2, plan_date: '2026-11-21', article_id: 2, object_id: 3, account_id: null, amount: 10, recurrence: 'none', done_dates: [] }];
  const d = payCalendar({ ops, planned, arts: A, objects: [{ id: 3, name: 'X' }], accounts: accs, from: '2026-11', to: '2026-11', today: '2026-11-17' });
  assert.equal(d.todayBalance, 70); assert.equal(d.closing, 60);
  assert.deepEqual(d.items.map(i => i.amount), [30, 10]); assert.deepEqual(d.skipped.map(a => a.name), ['Мценск']);
});

test('платёжный календарь по дням: те же строки, колонки по дням, остатки на день', () => {
  const A = [{ id: 1, name: 'Выручка', kind: 'income', dds_section: 'operating', opu_group: 'Выручка', sort: 1 }, { id: 2, name: 'ЗП', kind: 'expense', dds_section: 'operating', opu_group: 'Прямые расходы', sort: 2 }];
  const accs = [{ id: 1, name: 'ИП', opening_balance: 100, opening_date: '2026-01-01' }];
  const ops = [{ op_date: '2026-11-03', account_id: 1, article_id: 2, object_id: 3, amount: 30 }];
  const planned = [{ id: 1, plan_date: '2026-11-20', article_id: 1, object_id: 3, account_id: 1, amount: 50, recurrence: 'none', done_dates: [] }];
  const d = payCalendar({ ops, planned, arts: A, objects: [{ id: 3, name: 'X' }], accounts: accs, from: '2026-11', to: '2026-11', today: '2026-11-17', view: 'days' });
  assert.equal(d.cols.length, 30); assert.equal(d.colLabels[0], '01.11');
  assert.equal(d.status['2026-11-16'], 'факт'); assert.equal(d.status['2026-11-17'], 'факт + план'); assert.equal(d.status['2026-11-18'], 'план');
  const row = l => d.rows.find(r => r.label === l);
  assert.equal(row('Выручка').vals['2026-11-20'], 50); assert.equal(row('ЗП').vals['2026-11-03'], 30);
  assert.equal(row('Остаток на начало').vals['2026-11-03'], 100); assert.equal(row('Остаток на конец').vals['2026-11-03'], 70);
  assert.equal(row('Остаток на конец').vals['2026-11-30'], 120); assert.equal(row('Остаток на конец').total, 120);
});

test('Календарь показывает разрыв внутри месяца и день максимальной нехватки', () => {
  const planned = [
    {plan_date:'2026-01-05', article_id:2, amount:1700},
    {plan_date:'2026-01-06', article_id:3, amount:100},
    {plan_date:'2026-01-08', article_id:1, amount:500}
  ];
  const result = payCalendar({...base, ops:[], planned, today:'2026-01-01'});
  assert.deepEqual(result.gaps, [{start:'2026-01-05', end:'2026-01-07', peak:'2026-01-06', amount:300, planned:true}]);
  assert.equal(result.closing,200);
});

test('УСН: резерв относится к декабрю, а не дате оплаты; не меняет факт и исключает дубль после оплаты', () => {
  const taxArts = [...arts,{ id:14,name:'Налоги',kind:'expense',opu_group:'Налоги',dds_section:'operating' }];
  const plan={id:45,branch_id:2,article_id:14,object_id:9,account_id:1,amount:41005,plan_date:'2027-04-28',comment:'[УСН:2026-12] Резерв',recurrence:'none',done_dates:[]};
  const get=(planned,ops=[])=>usnReserves({planned,ops,arts:taxArts,branchId:2});
  const expected=[{branch_id:2,period:'2026-12',amount:41005}];
  assert.deepEqual(get([plan,{...plan,branch_id:1},{...plan,comment:'Обычный налог'},{...plan,recurrence:'monthly'}]),expected);
  assert.equal(usnReservePeriod(plan),'2026-12');
  assert.equal(usnReservePeriod({comment:'[УСН:2026-15]'}),null);
  const payment={...plan,op_date:'2027-04-28',period:'2026-12-01',amount:10005};
  assert.deepEqual(get([plan],[payment]),[{branch_id:2,period:'2026-12',amount:31000}]);
  assert.deepEqual(get([plan],[{...payment,amount:41005}]),[]);
  assert.deepEqual(get([{...plan,done_dates:['2027-04-28']}],[{...payment,amount:41005}]),[]);
  assert.deepEqual(get([plan],[{...payment,article_id:4}]),expected);
  const actual=[{branch_id:2,article_id:1,object_id:9,period:'2026-12-01',amount:271123.85}];
  assert.equal(profitability({ops:actual,arts:taxArts,objects,from:'2026-12',to:'2026-12'}).total.profit,271123.85);
  assert.equal(expandPlanned([plan],'2027-04-01','2027-04-30')[0].amount,41005);
});
