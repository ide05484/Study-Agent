-- pg_net을 public이 아닌 extensions 스키마에 둔다(보안 점검 extension_in_public 경고).
-- 20261209013936_dawn_replan_schedule.sql이 pg_net을 public에 설치했다. 그 파일은 이미 적용돼 고치지 않는다.
-- pg_net은 relocatable이 아니라 alter extension ... set schema가 안 되므로, public에 있을 때만 지우고 다시 만든다.
-- 안전한 이유: 확장이 net 스키마에 함수(net.http_post)와 응답 테이블을 다시 만들고,
-- 예약 작업(cron.job)의 SQL은 net.http_post를 이름으로 실행 시점에 찾아 쓴다.
-- 주의: net._http_response에 남은 지난 응답 기록은 사라진다(이미 보낸 요청에는 영향 없음).
-- 이미 extensions에 있거나 없으면 아무것도 하지 않는다.
create schema if not exists extensions;

do $$
begin
  if exists (
    select 1
    from pg_extension e
    join pg_namespace n on n.oid = e.extnamespace
    where e.extname = 'pg_net' and n.nspname = 'public'
  ) then
    execute 'drop extension pg_net';
    execute 'create extension pg_net with schema extensions';
  end if;
end
$$;
