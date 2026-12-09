-- 새벽 재분배 예약. 함수 주소와 비밀 값은 Vault에서 읽고, 둘 중 하나라도 없으면 아무것도 하지 않는다.
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;
create extension if not exists pg_net;

select cron.schedule(
  'dawn-replan',
  '10 * * * *',
  $$
  select net.http_post(
    url := u.decrypted_secret,
    headers := jsonb_build_object('content-type', 'application/json', 'x-dawn-replan-secret', s.decrypted_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
  from vault.decrypted_secrets u, vault.decrypted_secrets s
  where u.name = 'dawn_replan_url' and s.name = 'dawn_replan_secret';
  $$
);
