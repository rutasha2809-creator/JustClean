import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {readFileSync,readdirSync} from 'node:fs';
import {join,resolve,extname,sep} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const {chromium}=process.env.PWROOT?await import(pathToFileURL(join(process.env.PWROOT,'index.mjs'))):await import('playwright');
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'};
const server=createServer(async(req,res)=>{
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
  const seed={accounts:[{id:1,name:'Тестовый счёт',branch_id:1,active:true,opening_balance:0,opening_date:'2026-01-01',in_calendar:true},{id:2,name:'Другой счёт',branch_id:1,active:true,opening_balance:0,opening_date:'2026-01-01',in_calendar:true}]};
  const mock=readFileSync(join(root,'tests','mock-api.js'),'utf8');
  await page.addInitScript({content:'window.__SEED__='+JSON.stringify(seed)+';\n'+mock+'\n'+"window.__imports=[]; window.__registrations=[]; const originalLoad=window.__API__.load; window.__API__.load=async(t)=>t==='ops'?window.__imports:originalLoad(t); window.__API__.statementBindings=async(bank)=>window.__registrations.filter(x=>x.bank===bank);window.__API__.importStatement=async(args)=>{window.__registrations.push({bank:args.bank,account_id:args.acc});for(const e of args.entries){if(!window.__imports.some(o=>o.bank_key===e.bank_key))window.__imports.push({id:1000+window.__imports.length,branch_id:1,account_id:args.acc,...e});}return args.entries.length;};"});
  await page.goto('http://127.0.0.1:'+server.address().port+'/index.html');await page.locator('#bank-import').waitFor();
  const fixture=process.env.JUSTCLEAN_PDF_FIXTURE;
  if(!fixture)throw Error('Set JUSTCLEAN_PDF_FIXTURE to a complete four-operation SberBusiness PDF statement.');
  await page.locator('#bank-import').click();
  await page.locator('.modal input[type=file]').setInputFiles(fixture);
  await page.locator('[data-account]').waitFor({timeout:15000});
  assert.match(await page.locator('[data-status]').innerText(),/Операций: 4/);
  await page.locator('[data-account]').selectOption('1');
  const save=page.locator('.modal button').filter({hasText:'Сохранить выбранные операции'});
  assert.equal(await save.isEnabled(),false);
  assert.equal(await page.locator('[data-index]').count(),4);
  for(const fs of await page.locator('.modal fieldset').all()){
    await fs.locator('[data-art]').selectOption({index:1});await fs.locator('[data-obj]').selectOption({index:1});
  }
  assert.equal(await save.isEnabled(),true);
  await save.click();await page.locator('.modal').waitFor({state:'hidden',timeout:15000});
  assert.equal(await page.evaluate(()=>window.__imports.length),4);
  await page.locator('#bank-import').click();
  await page.locator('.modal input[type=file]').setInputFiles(fixture);
  await page.locator('[data-account]').waitFor({timeout:15000});
  assert.equal(await page.locator('[data-account]').inputValue(),'1');
  assert.equal(await page.locator('[data-account]').isEnabled(),false);
  assert.match(await page.locator('[data-summary]').innerText(),/Уже внесено: 4/);
  assert.equal(await page.locator('[data-index]').count(),0);
  assert.equal(await page.locator('.modal button').filter({hasText:'Сохранить выбранные операции'}).isEnabled(),false);
  assert.deepEqual(errors,[]);
  console.log('PASS browser: full PDF import (4 rows), classification validation, 4 saved in mock, repeat 0 new, account locked, no external traffic');
}finally{await browser?.close();await new Promise(r=>server.close(r));}

