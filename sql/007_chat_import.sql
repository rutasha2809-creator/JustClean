-- Additive migration, test before applying to production. No historical rows updated.
alter table cl_operations add column if not exists chat_key text;
create unique index if not exists cl_operations_chat_key_key on cl_operations(chat_key);
create or replace function cl_import_chat_rows(acc bigint, entries jsonb)
returns integer language plpgsql security invoker set search_path=public as $$
declare br bigint; e record; prior record; added integer:=0;
begin
  if cl_role() is distinct from 'editor' then raise exception 'Нужны права редактора'; end if;
  if entries is null or jsonb_typeof(entries)<>'array' or jsonb_array_length(entries)>500 then raise exception 'Некорректные данные чата'; end if;
  perform pg_advisory_xact_lock(hashtextextended('cl-account:'||acc,0));
  select branch_id into br from cl_accounts where id=acc and active;
  if not found then raise exception 'Счёт не найден или неактивен'; end if;
  for e in select * from jsonb_to_recordset(entries) as j(chat_key text,op_date date,period date,amount numeric,kind text,article_id bigint,object_id bigint,counterparty text,comment text,confirmed_distinct boolean)
  loop
    if e.chat_key is null or e.chat_key !~ '^chat:v1:[0-9a-f]{64}$' or e.op_date is null or e.amount is null or e.amount<=0 or e.amount>=1000000000000 or e.amount<>round(e.amount,2) or e.kind is null or e.kind not in ('income','expense')
       or (e.period is not null and extract(day from e.period)<>1) then raise exception 'Некорректная операция чата'; end if;
    if not exists(select from cl_articles a where a.id=e.article_id and a.active and a.kind=e.kind) then raise exception 'Статья не соответствует направлению'; end if;
    if not exists(select from cl_objects o where o.id=e.object_id and o.active and o.branch_id=br) then raise exception 'Объект не принадлежит филиалу счёта'; end if;
    select o.*,a.kind into prior from cl_operations o join cl_articles a on a.id=o.article_id where o.chat_key=e.chat_key;
    if found then
      if prior.account_id is distinct from acc or prior.op_date is distinct from e.op_date or prior.amount is distinct from e.amount or prior.kind is distinct from e.kind then raise exception 'Источник ранее внесён с другими реквизитами'; end if;
      continue;
    end if;
    if not coalesce(e.confirmed_distinct,false) and exists(select from cl_operations o join cl_articles a on a.id=o.article_id where o.account_id=acc and o.op_date=e.op_date and o.amount=e.amount and a.kind=e.kind) then raise exception 'Возможный дубль: обновите список и подтвердите отдельное движение'; end if;
    insert into cl_operations(branch_id,account_id,op_date,period,article_id,object_id,amount,counterparty,comment,chat_key)
    values(br,acc,e.op_date,e.period,e.article_id,e.object_id,e.amount,e.counterparty,e.comment,e.chat_key);
    added:=added+1;
  end loop;
  return added;
end $$;
revoke all on function cl_import_chat_rows(bigint,jsonb) from public;
grant execute on function cl_import_chat_rows(bigint,jsonb) to authenticated;

create or replace function cl_import_statement(acc bigint, bank text, span text, filename text, n integer, entries jsonb)
returns integer language plpgsql security invoker set search_path=public as $$
declare added integer; first_branch bigint; e record; k jsonb; prior record;
begin
  if cl_role() is distinct from 'editor' then raise exception 'Нужны права редактора'; end if;
  if bank is null or bank !~ '^[0-9]{20}$' or n is null or n < 0 or entries is null or jsonb_typeof(entries) <> 'array' or jsonb_array_length(entries)>n then
    raise exception 'Некорректные данные выписки';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(bank,0));
  perform pg_advisory_xact_lock(hashtextextended('cl-account:'||acc,0));
  select branch_id into first_branch from cl_accounts where id=acc and active;
  if not found then raise exception 'Счёт не найден или неактивен'; end if;
  if exists(select from cl_statement_account_links l where l.bank_account=bank and l.account_id<>acc)
     or exists(select from cl_statements s where s.bank_account=bank and s.account_id<>acc)
     or exists(select from cl_operations o where o.bank_key like '["'||bank||'",%' and o.account_id is distinct from acc) then
    raise exception 'Банковский счёт уже привязан к другому внутреннему счёту';
  end if;
  for e in select * from jsonb_to_recordset(entries) as j(op_date date,period date,article_id bigint,object_id bigint,amount numeric,counterparty text,comment text,bank_key text,confirmed_distinct boolean)
  loop
    k:=e.bank_key::jsonb;
    if k is null or jsonb_typeof(k)<>'array' or jsonb_array_length(k)<>6 or k->>0 is distinct from bank
       or left(k->>1,10) is distinct from e.op_date::text or e.amount is null or e.amount<=0
       or (k->>3)::numeric<0 or (k->>4)::numeric<0 or ((k->>3)::numeric=0)=((k->>4)::numeric=0)
       or ((k->>3)::numeric+(k->>4)::numeric) is distinct from (e.amount*100) then
      raise exception 'Не совпадают реквизиты банковской строки';
    end if;
    if not exists(select from cl_articles a where a.id=e.article_id and a.active and a.kind=case when (k->>3)::numeric>0 then 'expense' else 'income' end) then
      raise exception 'Статья не соответствует направлению движения';
    end if;
    if not exists(select from cl_objects o where o.id=e.object_id and o.active and o.branch_id=first_branch) then
      raise exception 'Объект не принадлежит филиалу счёта';
    end if;
    if exists(select from cl_operations o where o.bank_key=e.bank_key and o.account_id is distinct from acc) then
      raise exception 'Операция ранее внесена на другой счёт';
    end if;
    if not coalesce(e.confirmed_distinct,false) and not exists(select from cl_operations o where o.bank_key=e.bank_key)
      and exists(select from cl_operations o join cl_articles a on a.id=o.article_id where o.bank_key is null and o.account_id=acc and o.op_date=e.op_date and o.amount=e.amount and a.kind=case when (k->>3)::numeric>0 then 'expense' else 'income' end) then raise exception 'Возможный дубль ручной операции или чата; обновите список и подтвердите отдельное движение'; end if;
    -- The PDF has no timestamp: equal date, document, amount and opposing account
    -- are possible duplicates. An intentional separate operation needs a checked flag.
    if not coalesce(e.confirmed_distinct,false) and exists(
      select from cl_operations o
      where o.bank_key like '["'||bank||'",%' and o.bank_key<>e.bank_key
        and left(o.bank_key::jsonb->>1,10)=left(k->>1,10)
        and o.bank_key::jsonb->>2=k->>2
        and o.bank_key::jsonb->3=k->3 and o.bank_key::jsonb->4=k->4
        and btrim(o.bank_key::jsonb->>5)=btrim(k->>5)
    ) then raise exception 'Возможный дубль другой формы выписки; обновите список и подтвердите отдельное движение'; end if;
  end loop;
  insert into cl_statement_account_links(bank_account,account_id) values(bank,acc) on conflict do nothing;
  if not exists(select from cl_statement_account_links l where l.bank_account=bank and l.account_id=acc) then raise exception 'Банковский счёт уже связан с другим счётом'; end if;
  insert into cl_statements values(bank,span,acc,filename,n) on conflict do nothing;
  insert into cl_operations(branch_id,account_id,op_date,period,article_id,object_id,amount,counterparty,comment,bank_key)
  select first_branch,acc,incoming.op_date,incoming.period,incoming.article_id,incoming.object_id,incoming.amount,incoming.counterparty,incoming.comment,incoming.bank_key
  from jsonb_to_recordset(entries) as incoming(op_date date,period date,article_id bigint,object_id bigint,amount numeric,counterparty text,comment text,bank_key text)
  on conflict(bank_key) do nothing;
  get diagnostics added=row_count;
  return added;
end $$;
revoke all on function cl_import_statement(bigint,text,text,text,integer,jsonb) from public;
grant execute on function cl_import_statement(bigint,text,text,text,integer,jsonb) to authenticated;


-- A queue for the existing Excel export, not an external CRM API.
-- A pending batch can be downloaded again but is never prepared twice.
create table if not exists cl_crm_export_batches(
 id bigint generated always as identity primary key,
 created_at timestamptz not null default now(),
 completed_at timestamptz,
 payload jsonb not null
);
create unique index if not exists cl_crm_export_one_pending on cl_crm_export_batches((completed_at is null)) where completed_at is null;
create table if not exists cl_crm_export_items(
 operation_id bigint primary key,
 batch_id bigint not null references cl_crm_export_batches(id)
);
alter table cl_crm_export_batches enable row level security;
alter table cl_crm_export_items enable row level security;
drop policy if exists cl_crm_export_batch_editor on cl_crm_export_batches;
create policy cl_crm_export_batch_editor on cl_crm_export_batches for all to authenticated using(cl_role()='editor') with check(cl_role()='editor');
drop policy if exists cl_crm_export_item_editor on cl_crm_export_items;
create policy cl_crm_export_item_editor on cl_crm_export_items for all to authenticated using(cl_role()='editor') with check(cl_role()='editor');
grant select,insert,update on cl_crm_export_batches to authenticated;
grant select,insert on cl_crm_export_items to authenticated;
grant usage,select on sequence cl_crm_export_batches_id_seq to authenticated;
create or replace function cl_prepare_crm_export(ids bigint[], payload jsonb) returns bigint language plpgsql security invoker set search_path=public as $$
declare b bigint;
begin
 if cl_role() is distinct from 'editor' then raise exception 'Нужны права редактора'; end if;
 if ids is null or cardinality(ids)<1 or cardinality(ids)>1000 or payload is null or jsonb_typeof(payload)<>'object' then raise exception 'Некорректная выгрузка'; end if;
 perform pg_advisory_xact_lock(hashtextextended('cl-crm-export',0));
 if exists(select from cl_crm_export_batches where completed_at is null) then raise exception 'Есть незавершённая выгрузка'; end if;
 if exists(select from cl_crm_export_items where operation_id=any(ids)) then raise exception 'Часть операций уже включена в выгрузку'; end if;
 if exists(select from unnest(ids) i where not exists(select from cl_operations o where o.id=i)) then raise exception 'Операции не найдены'; end if;
 insert into cl_crm_export_batches(payload) values(payload) returning id into b;
 insert into cl_crm_export_items(operation_id,batch_id) select distinct unnest(ids),b;
 return b;
end $$;
create or replace function cl_complete_crm_export(batch bigint) returns boolean language plpgsql security invoker set search_path=public as $$
begin
 if cl_role() is distinct from 'editor' then raise exception 'Нужны права редактора'; end if;
 update cl_crm_export_batches set completed_at=now() where id=batch and completed_at is null;
 return found;
end $$;
revoke all on function cl_prepare_crm_export(bigint[],jsonb),cl_complete_crm_export(bigint) from public;
grant execute on function cl_prepare_crm_export(bigint[],jsonb),cl_complete_crm_export(bigint) to authenticated;
