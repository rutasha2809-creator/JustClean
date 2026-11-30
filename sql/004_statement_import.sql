-- Импорт одной выписки и подтверждённых строк одной транзакцией.
alter table cl_operations add column if not exists bank_key text unique;
create table if not exists cl_statements (
  bank_account text not null, period_label text not null, account_id bigint not null references cl_accounts(id),
  file_name text not null, operation_count integer not null, primary key(bank_account, period_label)
);
alter table cl_statements enable row level security;
drop policy if exists cl_statements_editor on cl_statements;
create policy cl_statements_editor on cl_statements for all to authenticated using (cl_role()='editor') with check (cl_role()='editor');
grant select,insert on cl_statements to authenticated;
create or replace function cl_import_statement(acc bigint, bank text, span text, filename text, n integer, entries jsonb)
returns integer language plpgsql security invoker set search_path=public as $$
declare added integer;
begin
  if cl_role() is distinct from 'editor' then raise exception 'Нужны права редактора'; end if;
  insert into cl_statements values(bank,span,acc,filename,n) on conflict do nothing;
  if not exists(select from cl_statements where bank_account=bank and period_label=span and account_id=acc) then
    raise exception 'Выписка уже привязана к другому счёту';
  end if;
  insert into cl_operations(branch_id,account_id,op_date,period,article_id,object_id,amount,counterparty,comment,bank_key)
  select a.branch_id,acc,e.op_date,e.period,e.article_id,e.object_id,e.amount,e.counterparty,e.comment,e.bank_key
  from cl_accounts a cross join jsonb_to_recordset(entries) as e(op_date date,period date,article_id bigint,object_id bigint,amount numeric,counterparty text,comment text,bank_key text)
  where a.id=acc on conflict(bank_key) do nothing;
  get diagnostics added=row_count;
  return added;
end $$;
revoke all on function cl_import_statement(bigint,text,text,text,integer,jsonb) from public;
grant execute on function cl_import_statement(bigint,text,text,text,integer,jsonb) to authenticated;
