-- 004_statement_import.sql must be applied first.
create unique index if not exists cl_operations_bank_key_key on cl_operations(bank_key);
create table if not exists cl_statement_account_links (
  bank_account text primary key check (bank_account ~ '^[0-9]{20}$'),
  account_id bigint not null references cl_accounts(id)
);
alter table cl_statement_account_links enable row level security;
drop policy if exists cl_statement_account_links_editor on cl_statement_account_links;
create policy cl_statement_account_links_editor on cl_statement_account_links for all to authenticated
  using (cl_role()='editor') with check (cl_role()='editor');
grant select,insert on cl_statement_account_links to authenticated;

-- Run only against a test database first. Keeps the public RPC signature and existing records.
-- Serialise imports for the same actual bank account, even for overlapping periods.
create or replace function cl_import_statement(acc bigint, bank text, span text, filename text, n integer, entries jsonb)
returns integer language plpgsql security invoker set search_path=public as $$
declare added integer; first_branch bigint; e record; k jsonb; prior record;
begin
  if cl_role() is distinct from 'editor' then raise exception 'Нужны права редактора'; end if;
  if bank is null or bank !~ '^[0-9]{20}$' or n is null or n < 0 or entries is null or jsonb_typeof(entries) <> 'array' or jsonb_array_length(entries)>n then
    raise exception 'Некорректные данные выписки';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(bank,0));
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

