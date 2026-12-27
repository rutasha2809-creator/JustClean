import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {readFileSync,readdirSync} from 'node:fs';
import {join,resolve,extname,sep} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const {chromium}=process.env.PWROOT?await import(pathToFileURL(join(process.env.PWROOT,'index.mjs'))):await import('playwright');
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.wasm':'application/wasm'};
const server=createServer(async(req,res)=>{
  if(req.url.includes('/ocr/'))console.log('OCR resource',req.url);
  let file=resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname));
  if(!file.startsWith(root+sep)){res.writeHead(404);res.end();return;}
  try{const data=await readFile(file);res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream'});res.end(data);}catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME});
  const ctx=await browser.newContext();
  const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async r=>r.request().url().startsWith('http://127.0.0.1:')?r.continue():r.abort());
  const sheetJS=readFileSync(join(root,'node_modules/xlsx/dist/xlsx.full.min.js'));
  await page.route('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',r=>r.fulfill({status:200,contentType:'text/javascript',body:sheetJS}));
  const seed={accounts:[{id:1,name:'Тестовый счёт',branch_id:1,active:true,opening_balance:0,opening_date:'2026-01-01',in_calendar:true},{id:2,name:'Другой счёт',branch_id:1,active:true,opening_balance:0,opening_date:'2026-01-01',in_calendar:true}]};
  const mock=readFileSync(join(root,'tests','mock-api.js'),'utf8');
  await page.addInitScript({content:'window.__SEED__='+JSON.stringify(seed)+';\n'+mock+'\n'+"window.__imports=[]; window.__registrations=[]; window.__batch=null;window.__exportItems=[];window.__API__.crmExports=async()=>({pending:window.__batch,items:window.__exportItems});window.__API__.prepareCrmExport=async({ids,payload})=>{window.__batch={id:1,payload};window.__exportItems=ids.map(operation_id=>({operation_id}));return 1;};window.__API__.completeCrmExport=async()=>{window.__batch=null;return true;}; const originalLoad=window.__API__.load; window.__API__.load=async(t)=>t==='ops'?window.__imports:originalLoad(t); window.__API__.importChatRows=async(args)=>{for(const e of args.entries){if(!window.__imports.some(o=>o.chat_key===e.chat_key))window.__imports.push({id:1000+window.__imports.length,branch_id:1,account_id:args.acc,...e});}return args.entries.length;};window.__API__.statementBindings=async(bank)=>window.__registrations.filter(x=>x.bank===bank);window.__API__.importStatement=async(args)=>{window.__registrations.push({bank:args.bank,account_id:args.acc});for(const e of args.entries){if(!window.__imports.some(o=>o.bank_key===e.bank_key))window.__imports.push({id:1000+window.__imports.length,branch_id:1,account_id:args.acc,...e});}return args.entries.length;};"});
  page.on('console',m=>{if(m.type()==='error')console.log('browser:',m.text());}); page.on('requestfailed',r=>console.log('request failed:',r.url(),r.failure()?.errorText));
  await page.goto('http://127.0.0.1:'+server.address().port+'/index.html');await page.locator('#bank-import').waitFor();

  console.log('operations screen ready');
  await page.locator('#chat-import').click();
  const fixture={name:'Synthetic Telegram',messages:[{id:1,type:'message',date:'2026-12-25T10:00:00',text:'Отзывы 1500 руб.'}]};
  await page.locator('[data-file]').setInputFiles({name:'result.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fixture))});
  await page.locator('[data-account]').selectOption('1');
  const save=page.locator('.modal button').filter({hasText:'Сохранить проверенные операции'});
  await save.waitFor();assert.equal(await save.isEnabled(),false);
  const fs=page.locator('.modal [data-chat-row]');
  assert.equal(await fs.locator('[data-amount]').inputValue(),'1500');
  await fs.locator('[data-use]').check();
  await fs.locator('[data-kind]').selectOption('expense');
  await fs.locator('[data-art]').selectOption({index:1});
  await fs.locator('[data-obj]').selectOption({index:1});
  assert.equal(await save.isEnabled(),true);
  await save.click();await page.locator('.modal').waitFor({state:'hidden',timeout:15000});
  assert.equal(await page.evaluate(()=>window.__imports.length),1);
  await page.locator('#chat-import').click();
  await page.locator('[data-file]').setInputFiles({name:'result.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fixture))});
  await page.locator('[data-account]').waitFor();await page.locator('[data-account]').selectOption('1');
  await page.locator('.modal [data-chat-row]').waitFor();assert.match(await page.locator('.modal [data-chat-row]').innerText(),/Уже внесено/);
  assert.equal(await save.isEnabled(),false);
  console.log('JSON import and repeat checked');
  const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=1000;c.height=200;const x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,1000,200);x.fillStyle='black';x.font='42px Arial';x.fillText('Отзывы 4321 руб.',30,80);x.fillText('Расход 7560 руб.',30,150);return c.toDataURL('image/png').split(',')[1]});
  await page.locator('[data-file]').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  const report=setInterval(async()=>{try{console.log('OCR status:',await page.locator('[data-status]').innerText());}catch{}},5000);
  try{await page.waitForFunction(()=>!document.querySelector('[data-file]').disabled && document.querySelector('[data-status]').textContent,{},{timeout:30000});}finally{clearInterval(report);}
  console.log('Final OCR status',await page.locator('[data-status]').innerText());
  assert.match(await page.locator('[data-preview]').innerText(),/4321/);
  assert.match(await page.locator('[data-preview]').innerText(),/7560/);
  assert.equal(await save.isEnabled(),false);
  assert.equal(await page.evaluate(()=>window.__imports.length),1);
  await page.locator('[data-pick]').click();
  await page.locator('[data-bulk-date]').fill('2026-12-25');
  await page.locator('[data-bulk-kind]').selectOption('expense');
  await page.locator('[data-bulk-object]').selectOption({index:1});
  await page.locator('[data-fill]').click();
  for(const f of await page.locator('[data-chat-row]').all()){assert.equal(await f.locator('[data-date]').inputValue(),'2026-12-25');assert.equal(await f.locator('[data-kind]').inputValue(),'expense');}
  assert.equal(await save.isEnabled(),false); // does not pick category or write
  await page.locator('[data-close]').click();
  await page.locator('#f-month').selectOption('2026-12');
  const getDownload=async click=>{const event=page.waitForEvent('download');await click();const d=await event;return readFile(await d.path());};
  const old=await getDownload(()=>page.locator('#xls').click());
  await page.locator('#crm-export').click();
  await page.locator('[data-crm] input[type=checkbox]').check();
  await page.locator('[data-crm] button[type=submit]').click();
  const first=await getDownload(()=>page.locator('[data-download]').click());
  const again=await getDownload(()=>page.locator('[data-download]').click());
  const XLSX=(await import('xlsx')).default;
  const rows=buf=>XLSX.utils.sheet_to_json(XLSX.read(buf,{type:'buffer'}).Sheets['Операции'],{header:1});
  assert.deepEqual(rows(old),rows(first));assert.deepEqual(rows(first),rows(again));
  page.once('dialog',d=>d.accept());await page.locator('[data-complete]').click();
  await page.locator('[data-crm] form').waitFor();
  assert.equal(await page.locator('[data-crm] input[type=checkbox]').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS browser: CRM export matches original workbook, pending re-download unchanged, completed operation excluded.');
  console.log('PASS browser: Telegram preview, checked import, exact repeat blocked; local Russian OCR from actual PNG, no external traffic or implicit write.');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
