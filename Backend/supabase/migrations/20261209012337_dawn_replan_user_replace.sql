-- 새벽 재분배 배치 토대: 서버(service_role)가 사용자를 지정해 계획을 교체할 수 있게 한다.
-- 본문은 내부 함수 private.replace_daily_tasks_impl 하나에 두고, 로그인 사용자용 public.replace_daily_tasks와
-- 서버용 public.replace_daily_tasks_for_user가 같은 본문을 부른다. 사용자 지정 함수는 service_role만 부를 수 있다.
-- 본문은 20261113014124_replace_daily_tasks_skip_done_today의 replace_daily_tasks에서 auth.uid() 확인을 빼고
-- 교재 소유 확인(b.user_id)을 더한 것이다.

-- 내부 함수를 두는 스키마. API로 노출하지 않고 로그인 사용자·서버만 함수를 부를 수 있게 한다.
create schema if not exists private;

revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- 사용자 id를 인자로 받는 계획 교체 본문. 호출하는 쪽이 사용자를 정하므로 직접 노출하지 않고
-- public의 두 함수만 이 함수를 부른다. security invoker라 로그인 사용자는 RLS가 본인 줄로 묶는다.
create or replace function private.replace_daily_tasks_impl(p_user_id uuid, p_from date, p_tasks jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_inserted integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('replace_daily_tasks:' || p_user_id::text, 0)
  );

  update public.daily_tasks
  set status = 'skipped'
  where user_id = p_user_id
    and task_date < p_from
    and status = 'pending';

  delete from public.daily_tasks
  where user_id = p_user_id
    and task_date >= p_from
    and status = 'pending';

  insert into public.daily_tasks (user_id, book_id, task_date, round, start_unit, end_unit)
  select p_user_id, t.book_id, t.task_date, t.round, t.start_unit, t.end_unit
  from pg_catalog.jsonb_to_recordset(coalesce(p_tasks, '[]'::jsonb)) as t (
    book_id uuid,
    task_date date,
    round integer,
    start_unit integer,
    end_unit integer
  )
  -- service_role은 RLS를 우회하므로 교재 소유를 여기서 확인한다.
  join public.books b on b.id = t.book_id and b.user_id = p_user_id
  where not (
    t.task_date = p_from
    and exists (
      select 1
      from public.daily_tasks d
      where d.user_id = p_user_id
        and d.book_id = t.book_id
        and d.task_date = p_from
        and d.status in ('done', 'partial')
    )
  );

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

comment on function private.replace_daily_tasks_impl(uuid, date, jsonb) is
  '계획 교체 본문. 사용자 id를 인자로 받는다. p_from 이전의 pending은 skipped로, p_from부터의 pending은 지우고 p_tasks를 넣는다. p_from 날짜에 이미 done·partial 줄이 있는 교재의 p_from 줄과 다른 사용자의 교재 줄은 넣지 않는다. public의 두 함수만 부른다. 넣은 줄 수를 돌려준다';

revoke execute on function private.replace_daily_tasks_impl(uuid, date, jsonb) from public, anon;
grant execute on function private.replace_daily_tasks_impl(uuid, date, jsonb) to authenticated, service_role;

-- 로그인 사용자용: 모양과 권한은 그대로이고, 본문은 내부 함수에 맡긴다.
create or replace function public.replace_daily_tasks(p_from date, p_tasks jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception '로그인한 사용자만 계획을 바꿀 수 있어요.' using errcode = '42501';
  end if;

  return private.replace_daily_tasks_impl(auth.uid(), p_from, p_tasks);
end;
$$;

comment on function public.replace_daily_tasks(date, jsonb) is
  '계획 교체(로그인 사용자 본인). p_from 이전의 pending은 skipped로, p_from부터의 pending은 지우고 p_tasks를 넣는다. p_from 날짜에 이미 done·partial 줄이 있는 교재의 p_from 줄은 넣지 않는다. 넣은 줄 수를 돌려준다';

revoke execute on function public.replace_daily_tasks(date, jsonb) from public, anon;
grant execute on function public.replace_daily_tasks(date, jsonb) to authenticated;

-- 서버용: 새벽 재분배 배치가 service_role로 사용자를 지정해 부른다. 로그인 사용자·anon은 부를 수 없다.
create or replace function public.replace_daily_tasks_for_user(p_user_id uuid, p_from date, p_tasks jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_user_id is null then
    raise exception '사용자를 정해야 계획을 바꿀 수 있어요.' using errcode = '22023';
  end if;

  return private.replace_daily_tasks_impl(p_user_id, p_from, p_tasks);
end;
$$;

comment on function public.replace_daily_tasks_for_user(uuid, date, jsonb) is
  '계획 교체(서버용). 사용자 id를 받아 replace_daily_tasks와 같은 교체를 한다. service_role만 부를 수 있다. 넣은 줄 수를 돌려준다';

revoke execute on function public.replace_daily_tasks_for_user(uuid, date, jsonb) from public, anon, authenticated;
grant execute on function public.replace_daily_tasks_for_user(uuid, date, jsonb) to service_role;

-- 새벽 재분배를 마친 공부 날짜. 배치가 사용자마다 하루 한 번만 돌게 하는 표시다.
alter table public.profiles add column last_replanned_on date;

comment on column public.profiles.last_replanned_on is
  '새벽 재분배를 마친 공부 날짜. 배치만 쓴다. profiles의 RLS가 for all이라 DB가 사용자 수정을 막지는 않는다';
