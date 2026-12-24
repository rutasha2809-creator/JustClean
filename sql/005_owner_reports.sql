-- JustClean. Только месячные итоги по всем филиалам, без Мценска.
begin;
alter table public.cl_members drop constraint if exists cl_members_role_check;
alter table public.cl_members add constraint cl_members_role_check
  check (role in ('pending','viewer','editor','owner'));

-- Блокируем прямое чтение и запись даже при наличии других разрешающих политик.
do $$
declare t text;
begin
  foreach t in array array['cl_objects','cl_accounts','cl_articles','cl_operations',
    'cl_planned','cl_branches','cl_branch_owners','cl_statements'] loop
    if to_regclass('public.'||t) is null then continue; end if;
    execute format('alter table public.%I enable row level security',t);
    execute format('drop policy if exists cl_owner_guard on public.%I',t);
    execute format('create policy cl_owner_guard on public.%I as restrictive for all to authenticated
      using (public.cl_role() <> ''owner'') with check (public.cl_role() <> ''owner'')',t);
  end loop;
end $$;

create or replace function public.cl_owner_reports() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if public.cl_role() is distinct from 'owner' then
    raise exception 'Требуется роль собственника' using errcode='42501';
  end if;
  return (
    with accounts as (
      select * from public.cl_accounts where name !~ '[Мм][Цц][Ее][Нн][Сс][Кк]'
    ), excluded as (
      select branch_id from public.cl_accounts where name ~ '[Мм][Цц][Ее][Нн][Сс][Кк]'
    ), excluded_transfers as (
      select o.branch_id,o.op_date,o.amount from public.cl_operations o
      join public.cl_articles a on a.id=o.article_id
      where a.dds_section='internal' and o.account_id not in (select id from accounts)
    ), objects as (
      select id,branch_id,name,is_common,active from public.cl_objects
      where branch_id not in (select branch_id from excluded) or name !~ '[Мм][Цц][Ее][Нн][Сс][Кк]|^[Мм][Ии][Рр][Аа][Тт][Оо][Рр][Гг]$'
    ), base as (
      select o.branch_id,o.object_id,o.article_id,o.period,o.op_date,o.amount
      from public.cl_operations o join objects ob on ob.id=o.object_id
      where (o.account_id is null or o.account_id in (select id from accounts))
        and (o.branch_id not in (select branch_id from excluded) or (
          coalesce(o.comment,'') !~ '[Мм][Цц][Ее][Нн]'
          and not (coalesce(o.comment,'') ~* '[Тт]ретьего юрлица|[Сс]редств.*[Аа][Бб][Кк]'
            and exists (select 1 from excluded_transfers t
              where t.branch_id=o.branch_id and t.op_date=o.op_date and t.amount=o.amount))
        ))
    ), totals as (
      select branch_id,object_id,article_id,period,null::date as op_date,sum(amount) amount
      from base where period is not null group by 1,2,3,4
      union all
      select b.branch_id,null::bigint,b.article_id,null::date,date_trunc('month',b.op_date)::date,sum(b.amount)
      from base b join public.cl_articles a on a.id=b.article_id
      where b.op_date is not null and (a.opu_group in ('Выручка','Налоги')
        or a.name ~* '^([Дд]ивиденды|[Вв]озврат дивидендов|[Вв]озврат вложений|[Вв]ложения собственных средств)|[Нн]алог|[Вв]знос'
        or exists (select 1 from public.cl_branch_owners w where w.branch_id=b.branch_id
          and b.article_id in (w.dividend_article_id,w.contribution_article_id)))
      group by 1,3,5
    ), movement as (
      select branch_id,opening_date d,opening_balance delta from accounts
      union all
      select o.branch_id,o.op_date,case when a.kind='income' then o.amount else -o.amount end
      from public.cl_operations o join accounts ac on ac.id=o.account_id
      join public.cl_articles a on a.id=o.article_id where o.op_date>=ac.opening_date
    ), cash as (
      select branch_id,date_trunc('month',d)::date as month,sum(delta) delta from movement group by 1,2
    ), branches as (select id,name,active from public.cl_branches),
    owners as (select id,branch_id,name,share,dividend_article_id,contribution_article_id,active
      from public.cl_branch_owners where active order by id),
    articles as (select id,name,kind,opu_group,dds_section,sort from public.cl_articles)
    select jsonb_build_object(
      'branches',coalesce((select jsonb_agg(b order by b.id) from branches b),'[]'),
      'owners',coalesce((select jsonb_agg(w order by w.id) from owners w),'[]'),
      'articles',coalesce((select jsonb_agg(a order by a.sort,a.id) from articles a),'[]'),
      'objects',coalesce((select jsonb_agg(o order by o.id) from objects o),'[]'),
      'ops',coalesce((select jsonb_agg(t) from totals t),'[]'),
      'cash',coalesce((select jsonb_agg(c) from cash c),'[]'))
  );
end $$;
revoke all on function public.cl_owner_reports() from public, anon;
grant execute on function public.cl_owner_reports() to authenticated;
notify pgrst, 'reload schema';
commit;
