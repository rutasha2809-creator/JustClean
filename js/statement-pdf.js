// SberBusiness complete PDF statements only. Never treat a payment receipt or a partial list as a full statement.
const money = v => {
  const x = String(v ?? '').trim().replace(/\s/g,'').replace(',','.');
  if (!x) return 0;
  if (!/^\d+(?:\.\d{1,2})?$/.test(x)) throw Error('Некорректная сумма в PDF.');
  const n=Math.round(Number(x)*100);
  if (!Number.isSafeInteger(n)) throw Error('Сумма PDF вне допустимого диапазона.');
  return n;
};
const months=['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
const mkDate=(d,m,y)=>{
  const s=y+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0');
  if (!Number.isFinite(Date.parse(s)) || new Date(s).toISOString().slice(0,10)!==s) throw Error('Некорректная дата в PDF.');
  return s;
};
const norm = s => String(s).replace(/\s+/g,' ').trim();
const textOf=items=>norm(items.sort((a,b)=>a.y-b.y||a.x-b.x).map(x=>x.text).join(' '));
function linesOf(items){
  const lines=[];
  for(const p of [...items].sort((a,b)=>a.y-b.y||a.x-b.x)){
    let l=lines.at(-1);
    if(!l||Math.abs(l.y-p.y)>1.5) lines.push(l={y:p.y,items:[]});
    l.items.push(p);
  }
  return lines.map(l=>norm(l.items.sort((a,b)=>a.x-b.x).map(x=>x.text).join(' ')));
}
const fail = msg => {throw Error(msg);};
const cols=[29,81,212,343,416,489,547,568,677,821];
export function parsePdfPages(pages){
  if (!pages.length) fail('Пустой PDF.');
  const first=pages[0], allFirst=linesOf(first.items).join(' ');
  const title=allFirst.match(/ВЫПИСКА ОПЕРАЦИЙ ПО ЛИЦЕВОМУ СЧЕТУ\s+(\d{20})/i);
  if(!title) fail('Требуется полная выписка СберБизнес (не список дебетовых/кредитовых операций, не справка и не платёжное поручение).');
  const account=title[1], periodMatch=allFirst.match(/за период с (\d{1,2}) ([а-яё]+) (\d{4}) г\.?\s+по (\d{1,2}) ([а-яё]+) (\d{4}) г\.?/i);
  if(!periodMatch) fail('Не распознан период полной PDF-выписки.');
  const [,d1,m1,y1,d2,m2,y2]=periodMatch;
  const from=mkDate(d1,months.indexOf(m1.toLowerCase())+1,y1), till=mkDate(d2,months.indexOf(m2.toLowerCase())+1,y2);
  if(from>till) fail('Некорректный период PDF-выписки.');
  const items=[];
  const summary={};
  for(const pg of pages){
    if(Math.abs(pg.width-842)>2 || Math.abs(pg.height-595)>2) fail('Неизвестный формат PDF-выписки.');
    const header=linesOf(pg.items).join(' ');
    const hasTable=header.includes('Сумма по дебету')&&header.includes('Сумма по кредиту')&&header.includes('№ документа')&&header.includes('Назначение платежа');
    if(!hasTable && !/Входящий остаток|Исходящий остаток|Итого оборотов|Количество операций/.test(header)) fail('Не распознаны колонки PDF-выписки.');
    const dateItems=hasTable?pg.items.filter(p=>p.x>=cols[0]&&p.x<cols[1]&&/^\d{2}\.\d{2}\.\d{4}$/.test(p.text.trim())):[];
    for (const p of dateItems){
      const [d,m,y]=p.text.trim().split('.');
      const date=mkDate(d,m,y);
      const lo=pg.ys.filter(v=>v<p.y).at(-1), hi=pg.ys.find(v=>v>p.y);
      // The top-of-page report date is outside the actual grid.
      if(lo==null||hi==null) continue;
      const row=pg.items.filter(x=>x.y>lo&&x.y<hi&&x.x>=cols[0]&&x.x<cols.at(-1));
      const cell=i=>row.filter(x=>x.x>=cols[i]&&x.x<cols[i+1]);
      if(textOf(cell(0))!==p.text.trim()) fail('Неоднозначная строка даты PDF.');
      const debit=money(textOf(cell(3))), credit=money(textOf(cell(4)));
      if((!debit===!credit)||debit<0||credit<0) fail('Не удалось определить направление операции PDF.');
      if(date<from||date>till) fail('Операция за пределами периода PDF.');
      const own=linesOf(cell(debit?1:2)), party=linesOf(cell(debit?2:1));
      if(own[0]!==account) fail('Счёт в строке PDF отличается от заголовка.');
      const doc=textOf(cell(5)), comment=textOf(cell(8));
      if(!doc||!party[0]) fail('Отсутствует документ или контрагент PDF.');
      const partyName=party.filter(x=>!/^\d{10,20}$/.test(x)).join(' ')||party[0];
      const key=JSON.stringify([account,date+'T00:00:00',doc,debit,credit,party[0]]);
      items.push({date,key,amount:(debit+credit)/100,kind:debit?'expense':'income',counterparty:partyName,comment,source:'PDF'});
    }
    const label=(s)=>pg.items.find(p=>p.text.trim()===s&&p.x<155);
    const count=label('Количество операций'), total=label('Итого оборотов');
    const values=(p)=>[...pg.items.filter(x=>Math.abs(x.y-p.y)<2 && x.x>155 && x.text.trim()).sort((a,b)=>a.x-b.x)].map(x=>x.text.trim());
    if(count){const c=values(count);if(summary.counts||c.length!==3||!c.every(x=>/^\d+$/.test(x))) fail('Не распознано контрольное количество операций PDF.');summary.counts=c.map(Number);}
    if(total){const t=values(total);if(summary.turnovers||t.length!==2) fail('Не распознаны контрольные обороты PDF.');summary.turnovers=t.map(money);}
  }
  if(!summary.counts||!summary.turnovers) fail('В PDF отсутствуют контрольные итоги.');
  if(new Set(items.map(x=>x.key)).size!==items.length) fail('В PDF есть неразличимые строки (нет времени проводки). Нужна XLSX-выписка.');
  const deb=items.filter(x=>x.kind==='expense'), cre=items.filter(x=>x.kind==='income');
  if(deb.length!==summary.counts[0]||cre.length!==summary.counts[1]||items.length!==summary.counts[2]||deb.reduce((a,x)=>a+money(x.amount),0)!==summary.turnovers[0]||cre.reduce((a,x)=>a+money(x.amount),0)!==summary.turnovers[1]) fail('Строки PDF не совпали с контрольными оборотами/числом операций. Импорт заблокирован.');
  return {account,period:'за период с '+d1+' '+m1+' '+y1+' г. по '+d2+' '+m2+' '+y2+' г.',items};
}
export async function readPdfData(data,lib){
  const doc=await lib.getDocument({data:new Uint8Array(data),isEvalSupported:false,useSystemFonts:true}).promise;
  try{
    const pages=[];
    for(let i=1;i<=doc.numPages;i++){
      const p=await doc.getPage(i), view=p.getViewport({scale:1}), tc=await p.getTextContent(), ops=await p.getOperatorList();
      const items=tc.items.filter(x=>x.str?.trim()&&x.transform).map(x=>{const [cx,cy]=view.convertToViewportPoint(x.transform[4],x.transform[5]);return {x:cx,y:cy,text:x.str.trim()};});
      const ys=[];
      for(let j=0;j<ops.fnArray.length;j++){
        if(ops.fnArray[j]!==lib.OPS.constructPath) continue;
        const b=ops.argsArray[j]?.[2];
        if(b?.length===4&&Math.abs(b[1]-b[3])<0.01&&b[0]<30&&b[2]>80) ys.push(Math.round((view.height-b[1])*10)/10);
      }
      pages.push({width:view.width,height:view.height,items,ys:[...new Set(ys)].sort((a,b)=>a-b)});
    }
    return parsePdfPages(pages);
  }finally{await doc.destroy();}
}
export async function readPdfStatement(file){
  const lib=await import('./vendor/pdfjs/pdf.min.mjs');
  lib.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdfjs/pdf.worker.min.mjs',import.meta.url).href;
  return readPdfData(await file.arrayBuffer(),lib);
}

