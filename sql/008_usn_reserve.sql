-- Только свод открытого резерва УСН для уже авторизованной роли собственника.
-- Не выдаёт платёжные реквизиты, комментарии, плановые операции или сырые факты.
begin;
create or replace function public.cl_owner_usn_reserves() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if public.cl_role() is distinct from 'owner' then
    raise exception 'Требуется роль собственника' using errcode='42501';
  end if;
  return (
    with plans as (
      select p.branch_id, substring(p.comment from '^\[УСН:([0-9]{4}-(0[1-9]|1[0-2]))\]') as period,
             sum(p.amount) as amount
      from public.cl_planned p
      join public.cl_articles a on a.id=p.article_id
      where p.branch_id=2 and a.kind='expense' and a.opu_group='Налоги'
        and p.recurrence='none' and not (p.plan_date=any(p.done_dates))
        and p.comment ~ '^\[УСН:[0-9]{4}-(0[1-9]|1[0-2])\]'
      group by 1,2
    ), paid as (
      select o.branch_id, to_char(o.period,'YYYY-MM') as period, sum(o.amount) amount
      from public.cl_operations o
      join public.cl_articles a on a.id=o.article_id
      where o.branch_id=2 and a.kind='expense' and a.opu_group='Налоги' and o.op_date is not null
        and substring(o.comment from '^\[УСН:([0-9]{4}-(0[1-9]|1[0-2]))\]')=to_char(o.period,'YYYY-MM')
      group by 1,2
    ), remaining as (
      select p.branch_id,p.period,round(greatest(0,p.amount-coalesce(a.amount,0)),2) as amount
      from plans p left join paid a on a.branch_id=p.branch_id and a.period=p.period
    )
    select coalesce(jsonb_agg(r order by r.branch_id,r.period),'[]') from remaining r where r.amount>0
  );
end $$;
revoke all on function public.cl_owner_usn_reserves() from public, anon;
grant execute on function public.cl_owner_usn_reserves() to authenticated;
notify pgrst, 'reload schema';
commit;
