// Deterministic review. A possible duplicate remains unchecked; it is never silently discarded.
export function bankKeyInfo(key){
  try{
    const a=JSON.parse(key);
    if(!Array.isArray(a)||a.length!==6||!/^\d{20}$/.test(a[0])||!/^\d{4}-\d{2}-\d{2}/.test(a[1])||!Number.isSafeInteger(a[3])||!Number.isSafeInteger(a[4])) return null;
    return {account:a[0],fingerprint:JSON.stringify([a[0],a[1].slice(0,10),String(a[2]),a[3],a[4],String(a[5]).trim()])};
  }catch{return null;}
}
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const cents=x=>Math.round(Number(x)*100);
const norm=x=>String(x||'').trim().replace(/\s+/g,' ').toLowerCase();
export function accountBinding(bank,registrations,ops,accounts){
  const ids=new Set();
  for(const s of registrations||[]) if(s.account_id!=null) ids.add(String(s.account_id));
  for(const o of ops) if(bankKeyInfo(o.bank_key)?.account===bank&&o.account_id!=null) ids.add(String(o.account_id));
  if(ids.size>1) return {error:'Этот банковский счёт уже связан с несколькими внутренними счетами. Импорт заблокирован до сверки.'};
  const id=[...ids][0]||null;
  if(id&&!accounts.some(a=>a.active&&same(a.id,id))) return {error:'Ранее привязанный счёт неактивен или отсутствует в выбранном филиале.'};
  return {id};
}
export function reviewStatement(statement,acc,ops,articles,objects){
  const arts=articles.filter(a=>a.active), sites=objects.filter(o=>o.active&&same(o.branch_id,acc.branch_id));
  const artOf=id=>articles.find(a=>same(a.id,id));
  const known=new Map(), fingerprints=new Map();
  for(const o of ops){
    if(o.bank_key){known.set(o.bank_key,o);const k=bankKeyInfo(o.bank_key);if(k){const s=fingerprints.get(k.fingerprint)||[];s.push(o);fingerprints.set(k.fingerprint,s);}}
  }
  return statement.items.map(item=>{
    const exact=known.get(item.key);
    if(exact) return {status:same(exact.account_id,acc.id)?'existing':'conflict'};
    const k=bankKeyInfo(item.key), cross=k&&(fingerprints.get(k.fingerprint)||[]).length>0;
    const manual=ops.some(o=>same(o.account_id,acc.id)&&o.op_date===item.date&&cents(o.amount)===cents(item.amount)&&artOf(o.article_id)?.kind===item.kind&&(!o.bank_key||!bankKeyInfo(o.bank_key)));
    if(cross||manual) return {status:'possible',reason:cross?'Возможный дубль другой формы/времени проводки':'Совпадает с ранее внесённой вручную операцией'};
    // Past entries are suggestions, not rules. Limit both the account and direction.
    const counterparty=norm(item.counterparty);
    const prior=counterparty&&ops.filter(o=>same(o.account_id,acc.id)&&same(o.branch_id,acc.branch_id)&&norm(o.counterparty)===counterparty&&artOf(o.article_id)?.kind===item.kind);
    let category=null,object=null;
    if(prior?.length){
      const ac=new Set(prior.map(o=>String(o.article_id))), oc=new Set(prior.map(o=>String(o.object_id)));
      if(ac.size===1&&arts.some(a=>same(a.id,prior[0].article_id)&&a.kind===item.kind))category=prior[0].article_id;
      if(oc.size===1&&sites.some(o=>same(o.id,prior[0].object_id)))object=prior[0].object_id;
    }
    return {status:'new',article_id:category,object_id:object};
  });
}

