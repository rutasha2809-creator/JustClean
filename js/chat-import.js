// Local-only source parsing. No inference or implicit financial writes.
const norm = v => String(v ?? '').normalize('NFKC').replace(/\s+/g,' ').trim();
const hex = b => [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
export const digest = async v => hex(await crypto.subtle.digest('SHA-256',typeof v==='string'?new TextEncoder().encode(v):v));
export const dateOf = v => {
  const d=String(v??''); let s=d.match(/\b(\d{4})-(\d{2})-(\d{2})/);
  if(!s){const m=d.match(/\b(\d{2})\.(\d{2})\.(\d{4})\b/);if(m)s=[m[0],m[3],m[2],m[1]];}
  if(!s||Number(s[1])<1900||Number(s[1])>2100)return '';
  const iso=s.slice(1).join('-'), t=new Date(iso+'T00:00:00Z');
  return !Number.isNaN(+t)&&t.toISOString().slice(0,10)===iso?iso:'';
};
export function amountHint(line){
  const blank={amount:'',kind:''};
  if(/https?:\/\/|#\s*\d+|^\s*\d+\s+(участник|сообщени|просмотр)/iu.test(line))return blank;
  const cleaned=line.replace(/\b\d{2}\.\d{2}\.\d{4}\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}:\d{2}(?::\d{2})?\b/g,' ').replace(/−/g,'-');
  // Match entire numeric expressions, including ambiguous/malformed ones, rather than a partial prefix.
  const hits=[...cleaned.matchAll(/(?<![\d.,])([+-]?\s*\d+(?:[.,]\d+|[ \u00a0\u202f]+\d+)*)(?!\d|[.,]\d)/g)];
  if(hits.length!==1)return blank;
  const raw=hits[0][1].trim(), digits=raw.replace(/^[+-]\s*/,'');
  let normalized;
  if(/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(digits))normalized=digits.replace(/\./g,'').replace(',','.');
  else if(/^\d{1,3}(?:[ \u00a0\u202f]+\d{3})+(?:[,.]\d{1,2})?$/.test(digits))normalized=digits.replace(/\s/g,'').replace(',','.');
  else if(/^\d+(?:[,.]\d{1,2})?$/.test(digits))normalized=digits.replace(',','.');
  else return blank;
  const value=Number(normalized);
  if(!Number.isFinite(value)||value===0)return blank;
  return {amount:value,kind:raw.startsWith('-')?'expense':raw.startsWith('+')?'income':''};
}
const flatten = t => Array.isArray(t)?t.map(x=>typeof x==='string'?x:x?.text||'').join(''):typeof t==='string'?t:'';
export async function makeRows(messages,scope,{propagateDates=true}={}){
  if(!scope)throw Error('Укажите постоянное название чата');
  const rows=[]; let omitted=0;
  for(const m of messages){
    const lines=flatten(m.text).split(/\r?\n/);
    let date=dateOf(m.date);
    for(const [i,raw] of lines.entries()){
      const line=norm(raw); if(!line)continue;
      date=dateOf(line)||(propagateDates?date:'');
      if(!/\d/.test(line)||/^(\d{4}-\d{2}-\d{2}|\d{2}\.\d{2}\.\d{4})$/.test(line)){omitted++;continue;}
      rows.push({key:'chat:v1:'+await digest(JSON.stringify([scope,String(m.id),i])),source:line,date,...amountHint(line)});
      if(rows.length>500)throw Error('Более 500 строк: разбейте экспорт на части без изменения исходных ID сообщений.');
    }
  }
  return {rows,omitted};
}
export function jsonMessages(text){
  const data=JSON.parse(text);
  if(!Array.isArray(data.messages)||!(data.name||data.id))throw Error('Нужен JSON-экспорт одного чата Telegram');
  const messages=data.messages.filter(m=>m.type==='message'&&m.id!=null);
  return {scope:norm(data.name||data.id),messages};
}
function htmlMessages(text){
  const doc=new DOMParser().parseFromString(text,'text/html');
  const scope=norm(doc.querySelector('.page_header .text')?.textContent);
  const messages=[...doc.querySelectorAll('.message.default[id^="message"]')].map(el=>{
    const body=el.querySelector('.body .text'); if(!body)return null;
    body.querySelectorAll('br').forEach(br=>br.replaceWith('\n'));
    return {id:el.id.replace(/^message/,''),date:el.querySelector('.date.details')?.title,text:body.textContent};
  }).filter(Boolean);
  if(!scope||!messages.length)throw Error('Не распознана структура HTML-экспорта Telegram.');
  return {scope,messages};
}
export async function readChatFile(file,scope='',progress=()=>{}){
  if(file.size>30*1024*1024)throw Error('Файл больше 30 МБ.');
  const bytes=await file.arrayBuffer(), extension=file.name.toLowerCase().split('.').pop();
  let src;
  if(extension==='json')src=jsonMessages(new TextDecoder().decode(bytes));
  else if(['html','htm'].includes(extension))src=htmlMessages(new TextDecoder().decode(bytes));
  else if(['png','jpg','jpeg','webp','bmp'].includes(extension)){
    const {default:{createWorker}}=await import('./vendor/ocr/tesseract.esm.min.js');
    const base=new URL('./vendor/ocr/',import.meta.url);
    const worker=await createWorker(['rus','eng'],1,{workerPath:new URL('worker.min.js',base).href,corePath:new URL('tesseract-core-lstm.js',base).href,langPath:base.href,workerBlobURL:false,cacheMethod:'none',logger:m=>progress(m.status+' '+Math.round((m.progress||0)*100)+'%')});
    try{const r=await worker.recognize(file);src={scope:'file:'+await digest(bytes),messages:[{id:'image',text:r.data.text}]};}
    finally{await worker.terminate();}
  } else if(extension==='txt')src={scope:'file:'+await digest(bytes),messages:[{id:'text',text:new TextDecoder().decode(bytes)}]};
  else throw Error('Поддерживаются JSON, HTML, TXT и PNG/JPG/WebP/BMP.');
  return makeRows(src.messages,src.scope.startsWith('file:')?src.scope:norm(scope)||src.scope,{propagateDates:!['png','jpg','jpeg','webp','bmp'].includes(extension)});
}
export function duplicateStatus(ops,articles,account,row){
  const existing=ops.find(o=>o.chat_key===row.key);
  if(existing)return String(existing.account_id)===String(account)?'existing':'conflict';
  return ops.some(o=>String(o.account_id)===String(account)&&o.op_date===row.date&&Number(o.amount)===Number(row.amount)&&articles.find(a=>a.id===o.article_id)?.kind===row.kind)?'possible':'new';
}
