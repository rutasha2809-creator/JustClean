import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
const sql=readFileSync(new URL('../sql/006_statement_safety.sql',import.meta.url),'utf8');
await db.exec("CREATE ROLE authenticated;\nCREATE TABLE cl_accounts(id bigint primary key,branch_id bigint not null,active boolean not null);\nCREATE TABLE cl_articles(id bigint primary key,kind text,active boolean);\nCREATE TABLE cl_objects(id bigint primary key,branch_id bigint,active boolean);\nCREATE TABLE cl_operations(id bigint generated always as identity primary key,branch_id bigint,account_id bigint,op_date date,period date,article_id bigint,object_id bigint,amount numeric,counterparty text,comment text,bank_key text unique);\nCREATE TABLE cl_statements(bank_account text not null,period_label text not null,account_id bigint not null references cl_accounts(id),file_name text not null,operation_count integer not null,primary key(bank_account,period_label));\nCREATE FUNCTION cl_role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT COALESCE(current_setting('app.test_role',true),'editor') $$;\nGRANT SELECT ON cl_accounts,cl_articles,cl_objects,cl_operations,cl_statements TO authenticated;\nGRANT INSERT ON cl_operations,cl_statements TO authenticated;\nGRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;\nINSERT INTO cl_accounts VALUES (1,1,true),(2,2,true),(3,1,false);\nINSERT INTO cl_articles VALUES (11,'expense',true),(12,'income',true),(13,'expense',false);\nINSERT INTO cl_objects VALUES(101,1,true),(102,2,true),(103,1,false);\n");
await db.exec(sql);
await db.exec("INSERT INTO cl_operations(branch_id,account_id,op_date,period,article_id,object_id,amount,counterparty,comment) VALUES(1,1,'2026-01-01','2026-01-01',11,101,123.45,'Historical','unchanged')");
const historical=(await db.query('SELECT * FROM cl_operations')).rows;
await db.exec(readFileSync(new URL('../sql/007_chat_import.sql',import.meta.url),'utf8'));
const afterMigration=(await db.query('SELECT * FROM cl_operations')).rows;
assert.deepEqual(afterMigration.map(({chat_key,...o})=>o),historical);
assert.equal(afterMigration[0].chat_key,null);
console.log('PASS migration preserves existing operation exactly');
await db.exec("SET ROLE authenticated; SET app.test_role='editor';");
const bank='40802800000000000001', bank2='40802800000000000002', bank3='40802800000000000003';
const key=(stamp='2026-12-10T00:00:00',doc='7',b=bank)=>JSON.stringify([b,stamp,doc,15000,0,'1234567890']);
const row=(k=key())=>({op_date:'2026-12-10',period:'2026-12-01',article_id:11,object_id:101,amount:150,counterparty:'Test',comment:'Synthetic',bank_key:k,confirmed_distinct:false});
async function imp(acc=1,b=bank,span='date1',entries=[row()],n=entries.length){let r=await db.query('SELECT cl_import_statement($1::bigint,$2::text,$3::text,$4::text,$5::integer,$6::jsonb) AS added',[acc,b,span,'fixture.pdf',n,JSON.stringify(entries)]);return r.rows[0].added;}
let pass=0;
async function check(name,fn){await fn();pass++;console.log('PASS',name);}
await check('first import and exact repeat',async()=>{assert.equal(await imp(),1);assert.equal(await imp(),0);});
await check('binding carried across periods',async()=>{await assert.rejects(imp(2,bank,'date2',[]),/другому/);});
await check('cross-format fingerprint requires separate confirmation',async()=>{const r=row(key('2026-12-10T11:10:00'));await assert.rejects(imp(1,bank,'date2',[r]),/Возможный дубль/);assert.equal(await imp(1,bank,'date2',[{...r,confirmed_distinct:true}]),1);});
await check('equal amount, different bank document is distinct',async()=>{assert.equal(await imp(1,bank,'date3',[row(key('2026-12-10T00:00:00','8'))]),1);});
await check('wrong branch, direction, amount, and account keys rejected',async()=>{for(const r of [{...row(key('2026-12-10T00:00:00','9')),object_id:102},{...row(key('2026-12-10T00:00:00','9')),article_id:12},{...row(key('2026-12-10T00:00:00','9')),amount:151},row(key('2026-12-10T00:00:00','9',bank2))])await assert.rejects(imp(1,bank,'date4',[r]));});
await check('no partial write if one of two rows fails',async()=>{const before=(await db.query('SELECT count(*)::int AS n FROM cl_operations')).rows[0].n;await assert.rejects(imp(1,bank,'bad',[row(key('2026-12-10T00:00:00','10')),{...row(key('2026-12-10T00:00:00','11')),amount:151}]));assert.equal((await db.query('SELECT count(*)::int AS n FROM cl_operations')).rows[0].n,before);});
await check('zero statement binds account and does not create financial operation',async()=>{assert.equal(await imp(2,bank2,'empty',[]),0);assert.equal((await db.query('SELECT account_id::int AS id FROM cl_statement_account_links WHERE bank_account=$1',[bank2])).rows[0].id,2);await assert.rejects(imp(1,bank2,'empty2',[]),/другому/);});
await check('existing legacy registration holds binding',async()=>{await db.exec("INSERT INTO cl_statements VALUES ('"+bank3+"','old',2,'legacy.pdf',0)");await assert.rejects(imp(1,bank3,'new',[]),/другому/);});
await check('viewer cannot import or read bank account binding',async()=>{await db.exec("SET app.test_role='viewer'");await assert.rejects(imp(1,bank,'view',[]),/права редактора/);assert.equal((await db.query('SELECT count(*)::int AS n FROM cl_statement_account_links')).rows[0].n,0);await db.exec("SET app.test_role='editor'");});
await check('invalid row count and inactive account blocked',async()=>{await assert.rejects(imp(1,bank,'bad',[row()],0),/Некорректные данные/);await assert.rejects(imp(3,'40802800000000000004','bad',[]),/неактивен/);});

const chat=(n=1,patch={})=>({chat_key:'chat:v1:'+String(n).padStart(64,'0'),op_date:'2026-12-25',amount:700,kind:'expense',article_id:11,object_id:101,...patch});
const chatImp=async(rows,acc=1)=>(await db.query('SELECT cl_import_chat_rows($1::bigint,$2::jsonb) AS added',[acc,JSON.stringify(rows)])).rows[0].added;
await check('chat first import exact repeat, conflict',async()=>{
  assert.equal(await chatImp([chat()]),1);assert.equal(await chatImp([chat()]),0);await assert.rejects(chatImp([chat(1,{amount:701})]),/другими/);
  await assert.rejects(chatImp([chat(1,{object_id:102})],2),/другими/);
});
await check('possible duplicate requires confirmation, atomic rollback',async()=>{
  const before=(await db.query('SELECT count(*)::int AS n FROM cl_operations')).rows[0].n;
  await assert.rejects(chatImp([chat(2,{amount:701}),chat(3)]),/Возможный дубль/);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM cl_operations')).rows[0].n,before);
  assert.equal(await chatImp([chat(3,{confirmed_distinct:true})]),1);
});
await check('bank to chat and chat to bank duplicates',async()=>{
  await assert.rejects(chatImp([chat(4,{op_date:'2026-12-10',amount:150})]),/Возможный дубль/);
  const k=JSON.stringify([bank,'2026-12-25T10:00:00','55',70000,0,'1234567890']);
  const r={...row(k),op_date:'2026-12-25',amount:700};
  await assert.rejects(imp(1,bank,'chatdup',[r]),/Возможный дубль/);
  assert.equal(await imp(1,bank,'chatdup',[{...r,confirmed_distinct:true}]),1);
});
await check('chat wrong article, branch, invalid amount and viewer blocked',async()=>{
  for(const r of [chat(5,{article_id:12}),chat(5,{object_id:102}),chat(5,{amount:1.123})])await assert.rejects(chatImp([r]));
  await db.exec("SET app.test_role='viewer'");await assert.rejects(chatImp([chat(5)]),/права редактора/);await db.exec("SET app.test_role='editor'");
});
await check('CRM queue prevents preparation twice and retains existing operations snapshot',async()=>{
  const ids=(await db.query('SELECT id::int FROM cl_operations ORDER BY id LIMIT 2')).rows.map(r=>r.id);
  const payload={rows:[['oldformat'],['two']],meta:['test'],name:'Операции'};
  const prep=async(list)=>(await db.query('SELECT cl_prepare_crm_export($1::bigint[],$2::jsonb) AS b',[list,JSON.stringify(payload)])).rows[0].b;
  const b=await prep(ids);
  assert.deepEqual((await db.query('SELECT payload FROM cl_crm_export_batches WHERE id=$1',[b])).rows[0].payload,payload);
  await assert.rejects(prep(ids),/незавершённая/);
  await db.query('SELECT cl_complete_crm_export($1)',[b]);
  await assert.rejects(prep(ids),/уже включена/);
  await db.exec("SET app.test_role='viewer'");
  assert.equal((await db.query('SELECT count(*)::int AS n FROM cl_crm_export_batches')).rows[0].n,0);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM cl_crm_export_items')).rows[0].n,0);
  await assert.rejects(prep(ids),/права редактора/);
  await db.exec("SET app.test_role='editor'");
});
console.log('TOTAL '+pass+' postgres tests');
await db.close();


