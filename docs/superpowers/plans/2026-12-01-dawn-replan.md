# 새벽 재분배 배치 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 매일 사용자 시간대 새벽 2~3시대에 서버가 사용자마다 계획을 다시 나눠 저장하고, 앱을 열 때 하던 이월을 없앤다.

**Architecture:** `pg_cron`이 매시 10분에 `pg_net`으로 Edge Function `dawn-replan`을 부른다. 함수는 비밀 값을 확인한 뒤 서비스 권한으로 때가 된 사용자만 골라, 사용자 id를 받게 바꾼 `_shared/replan.ts`로 다시 나눈다. 계획 교체는 서버 전용 DB 함수가 하고, 기존 로그인 사용자 함수와 같은 내부 함수를 쓴다.

**Tech Stack:** Supabase(Postgres 17 · pg_cron · pg_net · Vault · Edge Functions/Deno) · `@supabase/server` · React 19 · Deno test · Vitest

**Spec:** [새벽 재분배 배치 설계](../specs/2026-12-01-dawn-replan-design.md)

## 이 계획에서 정한 것 (설계가 만드는 사람에게 맡긴 것)

| 항목 | 결정 |
|---|---|
| 내부 DB 함수 | `private.replace_daily_tasks_impl(p_user_id uuid, p_from date, p_tasks jsonb)`. `private`는 API에 드러나지 않는 스키마다. 두 공개 함수가 이것을 부른다 |
| `replan` 모양 | `replan(sb, userId, writer = "own")`. `writer`는 `"own"`(로그인 사용자) 또는 `"service"`(배치) |
| 함수 인증 | `withSupabase({ auth: "none" })` + 요청 머리말 `x-dawn-replan-secret` 비교. DB 접근은 `ctx.supabaseAdmin` |
| 처리 순서 | 사용자를 한 명씩 차례로. 상한은 두지 않는다 |
| 오류 로그 | 오류 문구만. 사용자 id·교재 이름을 남기지 않는다 |
| 개발 비밀 값 | 무작위 값을 만들어 `.env`와 Vault에 화면 출력 없이 넣는다 |

## Global Constraints

- 예약 작업 이름 `dawn-replan`, 일정 `10 * * * *`(UTC). Vault 값 이름 `dawn_replan_url`·`dawn_replan_secret`. 함수 환경 변수 `DAWN_REPLAN_SECRET`.
- 대상은 사용자 시간대로 **2시대 또는 3시대**이고 `last_replanned_on`이 오늘 공부 날짜(`studyDayKey`)보다 이전이거나 null인 사용자다.
- `profiles.last_replanned_on date`(null 허용)는 배치만 쓴다. 성공했을 때만 갱신한다. 시험일이 없거나 지난 사용자도 성공이다.
- `replace_daily_tasks_for_user`의 실행 권한은 `service_role`만. 사용자별 잠금 키는 `replace_daily_tasks:<user_id>`로 기존과 같다.
- 서비스 권한을 쓰는 모든 조회는 사용자 id로 명시적으로 거른다. 넣는 줄의 교재는 그 사용자의 교재여야 한다.
- 함수 쪽 비밀 값이 비어 있으면 모든 요청을 401로 거절한다.
- 나누는 규칙(`_shared/plan.ts`)은 바꾸지 않는다. `plan-generator`·`chat`의 즉시 재분배 동작은 그대로다.
- 이미 배포된 마이그레이션 파일은 고치지 않는다. 새 마이그레이션은 `npx supabase migration new <이름>`.
- 비밀 값·사용자 UUID는 마이그레이션·커밋·History·로그·대화에 적지 않는다.
- ☁️ 단계(`secrets set`, `db push`, `functions deploy`, Vault 입력, 개발 DB 쓰기)는 개발 프로젝트에만, 실행 전에 사용자 승인. `main`에는 병합하지 않는다.
- 문구·주석은 한국어(화면 문구는 해요체). Task마다 `feature/dawn_replan`에 경로를 지정해 커밋하고 Claude 표시 줄을 넣지 않는다. push는 사용자가 요청할 때만.

## Review Focus

1. **앱을 열어 둔 채 계획이 다시 나뉜 뒤 체크** — 옛 분량이라 저장 실패 안내가 보이고 분량을 다시 불러온다(체크가 엉뚱한 분량에 들어가지 않는다) → Task 5 확인
2. **비밀 값이 없거나 비었거나 틀림** — 401이고 DB를 읽지 않는다 → Task 3 `secret_test`, Task 5
3. **한 사용자의 재분배가 실패** — 나머지는 계속되고 실패한 사용자는 표시하지 않아 다음 시간에 다시 한다 → Task 3 `run_test`
4. **시험일이 없거나 지난 사용자** — 오류 없이 성공 처리하고 같은 날 다시 시도하지 않는다 → Task 2 `replan_test`, Task 3 `run_test`
5. **30분 오프셋·서머타임 시간대, 잘못된 시간대 값** — 하루에 한 번만 걸리고, 잘못된 값은 건너뛴다 → Task 3 `due_test`

## 실행 방식

| Task | 방식 | 이유 |
|---|---|---|
| 1~3 | Subagent + 리뷰 | 권한·보안이 걸린 DB와 서버 코드 |
| 4 | Native | 파일 하나 삭제와 호출 제거 |
| 5 | Native ☁️ | 비밀 값, 반영, 배포, 개발 DB 확인, 문서 |
| 끝 | 계획 범위 리뷰(task-reviewer + code-reviewer, 같은 diff) | |

---

### Task 1: DB — 사용자 지정 계획 교체와 완료 날짜 칸

**Files:**
- Create: `Backend/supabase/migrations/<timestamp>_dawn_replan_user_replace.sql`
- Read: `Backend/supabase/migrations/20261113014124_replace_daily_tasks_skip_done_today.sql`(지금 함수)

**Interfaces:**
- Produces:
  - `private.replace_daily_tasks_impl(p_user_id uuid, p_from date, p_tasks jsonb) returns integer`
  - `public.replace_daily_tasks(p_from date, p_tasks jsonb) returns integer` (모양·권한 그대로)
  - `public.replace_daily_tasks_for_user(p_user_id uuid, p_from date, p_tasks jsonb) returns integer`
  - `public.profiles.last_replanned_on date`

- [x] **Step 1:** `cd Backend; npx supabase migration new dawn_replan_user_replace`.
- [x] **Step 2:** 스키마 `private`를 만든다(`if not exists`). `public`·`anon`의 권한을 거두고 `authenticated`·`service_role`에 `usage`를 준다.
- [x] **Step 3:** `private.replace_daily_tasks_impl`을 만든다. `security invoker`, `set search_path = ''`. 본문은 지금 `replace_daily_tasks`에서 `auth.uid()` 확인을 뺀 것(잠금 → 지난 `pending`을 `skipped` → `p_from`부터 `pending` 삭제 → 삽입, 오늘 끝낸 교재의 `p_from` 줄 거르기)이고, `v_user_id`는 `p_user_id`, 교재 조인은 `b.id = t.book_id and b.user_id = p_user_id`다. 실행 권한은 `public`·`anon`에서 거두고 `authenticated`·`service_role`에 준다(RLS가 로그인 사용자를 본인 줄로 묶는다).
- [x] **Step 4:** `public.replace_daily_tasks`를 `create or replace`한다. `auth.uid()`가 null이면 지금과 같은 오류(`'로그인한 사용자만 계획을 바꿀 수 있어요.'`, `42501`), 아니면 내부 함수를 `auth.uid()`로 부른다. 권한 문(`revoke`·`grant`)은 지금과 같게 다시 적는다.
- [x] **Step 5:** `public.replace_daily_tasks_for_user`를 만든다. `p_user_id`가 null이면 `22023` 오류, 아니면 내부 함수를 부른다. `public`·`anon`·`authenticated`에서 실행 권한을 거두고 `service_role`에만 준다.
- [x] **Step 6:** `alter table public.profiles add column last_replanned_on date;`와 칸 설명(`새벽 재분배를 마친 공부 날짜. 배치만 쓴다`). 함수마다 `comment on function`.
- [x] **Step 7: 대조** — 지금 함수와 새 내부 함수를 줄 단위로 견줘 바뀐 곳이 위의 것뿐인지 확인해 보고서에 적는다. DB 반영은 Task 5에서 한다.
- [x] **Step 8: 커밋** — `feat: 서버가 사용자별로 계획을 교체하는 DB 함수`

### Task 2: `replan`을 사용자 범위로

**Files:**
- Modify: `Backend/supabase/functions/_shared/replan.ts`, `Backend/supabase/functions/plan-generator/index.ts`, `Backend/supabase/functions/chat/index.ts`(`answerConfirm`의 `replan` 호출)
- Create: `Backend/supabase/functions/_shared/replan_test.ts`

**Interfaces:**
- Consumes: Task 1의 DB 함수 이름과 인자
- Produces:
  - `export type ReplanWriter = "own" | "service"`
  - `replan(sb: SupabaseClient, userId: string, writer: ReplanWriter = "own"): Promise<ReplanResult>`
  - `"own"` → rpc `replace_daily_tasks` `{ p_from, p_tasks }`, `"service"` → rpc `replace_daily_tasks_for_user` `{ p_user_id: userId, p_from, p_tasks }`

- [x] **Step 1: 테스트** — `replan_test.ts`에 `from(table)` 체인(`select`·`eq`·`in`·`single`, await 가능)과 `rpc`를 흉내 내며 호출을 기록하는 작은 가짜 클라이언트를 둔다(`replan.ts`는 supabase-js를 타입으로만 가져와 테스트에서 불러올 수 있다). 시험일은 `studyDayKey(new Date(), "Asia/Seoul")` 기준으로 만들어 날짜가 지나도 깨지지 않게 한다.
  - `replan: 모든 조회를 사용자로 거른다` — 시험이 3일 뒤(D-8 조회까지 일어남)일 때 `profiles` 조회에 `eq("id","user-a")`, `books` 1건과 `daily_tasks` 2건 조회에 모두 `eq("user_id","user-a")`.
  - `replan: service는 사용자 지정 함수로 교체한다` — rpc 이름이 `replace_daily_tasks_for_user`, 인자에 `p_user_id: "user-a"`.
  - `replan: own은 기존 함수로 교체한다` — rpc 이름이 `replace_daily_tasks`, 인자에 `p_user_id`가 없다.
  - `replan: 시험일이 없으면 빈 계획으로 교체하고 끝낸다` — `skipped: "no_exam_date"`, rpc `p_tasks: []`, `books`를 읽지 않는다.
- [x] **Step 2: 실패 확인** — `cd Backend; npm test` → `replan_test.ts` 실패.
- [x] **Step 3:** `replan`을 위 모양으로 바꾼다. 파일 머리 주석에 배치(서비스 권한)는 RLS가 없어 여기 필터가 유일한 경계라는 것을 적는다.
- [x] **Step 4:** `plan-generator`는 `ctx.userClaims?.id`를 넘기고 없으면 401(`{ error: "unauthorized" }`). `chat`의 `answerConfirm`은 `replan(sb, userId)`.
- [x] **Step 5: 확인** — `npm test` 전부 통과, `npx deno check --no-lock --config supabase/functions/chat/deno.json supabase/functions/chat/index.ts`, `npx deno check --no-lock --config supabase/functions/plan-generator/deno.json supabase/functions/plan-generator/index.ts` 오류 없음.
- [x] **Step 6: 커밋** — `refactor: replan이 사용자 id로 조회를 거르게`

### Task 3: `dawn-replan` 함수와 예약

**Files:**
- Create: `Backend/supabase/functions/dawn-replan/`의 `index.ts`, `deno.json`, `due.ts`, `due_test.ts`, `secret.ts`, `secret_test.ts`, `run.ts`, `run_test.ts`
- Create: `Backend/supabase/migrations/<timestamp>_dawn_replan_schedule.sql`
- Modify: `Backend/supabase/config.toml`

**Interfaces:**
- Consumes: `replan(sb, userId, "service")`(Task 2), `studyDayKey`(`_shared/date.ts`), `profiles.last_replanned_on`(Task 1)
- Produces:
  - `isDawnReplanDue(now: Date, timeZone: string, lastReplannedOn: string | null): boolean`
  - `secretMatches(provided: string | null, expected: string | undefined): Promise<boolean>`
  - `interface ReplanCandidate { id: string; timezone: string; last_replanned_on: string | null }`
  - `interface DawnSummary { due: number; ok: number; failed: number }`
  - `runDawnReplan(candidates: ReplanCandidate[], now: Date, deps: { replanUser(userId: string): Promise<void>; markDone(userId: string, studyDay: string): Promise<void>; onError(error: unknown): void }): Promise<DawnSummary>`

- [x] **Step 1: `due_test.ts`**
  - 서울: `2026-12-02T01:59:59+09:00` false, `02:00:00+09:00` true, `03:59:59+09:00` true, `04:00:00+09:00` false.
  - 서울 `2026-12-02T03:10:00+09:00`: 마지막 날짜 `"2026-12-02"` false, `"2026-12-01"` true, `null` true.
  - `Asia/Kolkata`: `2026-12-01T20:10:00Z`(현지 01:40) false, `2026-12-01T21:10:00Z`(현지 02:40) true.
  - `America/New_York` 서머타임 시작일: `2027-03-14T07:10:00Z`(현지 03:10) true.
  - `"Nowhere/City"` → false(예외를 던지지 않음).
- [x] **Step 2: `secret_test.ts`** — 같으면 true. 다름, 길이 다름, `provided` null, `expected` undefined, 둘 다 `""`는 모두 false.
- [x] **Step 3: `run_test.ts`**
  - 때가 된 사용자만 `replanUser`를 부르고, 한 명씩 순서대로 부른다.
  - 셋 중 둘째의 `replanUser`가 던지면 셋째까지 진행하고 `{ due: 3, ok: 2, failed: 1 }`, 둘째는 `markDone`하지 않으며 `onError`가 한 번 불린다.
  - `markDone`이 던지면 그 사용자는 `failed`다.
  - `markDone`의 날짜는 그 사용자 시간대의 `studyDayKey(now, timezone)`다.
  - 때가 된 사용자가 없으면 `{ due: 0, ok: 0, failed: 0 }`.
- [x] **Step 4: 실패 확인** — `npm test`.
- [x] **Step 5:** `due.ts`·`secret.ts`·`run.ts`를 구현한다(supabase를 import하지 않는다). `due.ts`는 `Intl`의 시(`hourCycle: "h23"`)가 2 또는 3이고 `studyDayKey(now, timeZone)`가 `lastReplannedOn`보다 뒤인지 본다. `secretMatches`는 두 값의 SHA-256 요약을 전체 길이로 비교한다.
- [x] **Step 6:** `index.ts` — 순서: 비밀 값 확인(틀리면 401, DB 접근 없음) → `ctx.supabaseAdmin`으로 `profiles`의 `id, timezone, last_replanned_on` 조회(실패하면 500) → `runDawnReplan`(`replanUser`는 `replan(ctx.supabaseAdmin, id, "service")`, `markDone`은 그 `id`의 `last_replanned_on` 갱신이며 오류면 던짐, `onError`는 오류 문구만 `console.error`) → `console.log(JSON.stringify({ call: "dawn_replan", ...summary, ms }))` → 요약을 JSON으로 응답. 서비스 권한 클라이언트는 위 세 일에만 쓴다. `deno.json`의 imports는 `plan-generator`와 같다.
- [x] **Step 7:** `config.toml`에 `[functions.dawn-replan]`(`enabled = true`, `verify_jwt = false`, `import_map`, `entrypoint`)을 더하고 이유를 주석으로 적는다.
- [x] **Step 8:** `npx supabase migration new dawn_replan_schedule`에 아래를 적는다.

```sql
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
```

- [x] **Step 9: 확인·커밋** — `npm test`, `npx deno check --no-lock --config supabase/functions/dawn-replan/deno.json supabase/functions/dawn-replan/index.ts` → `feat: 새벽 재분배 함수와 예약`

### Task 4: 앱을 열 때 하던 이월 없애기 (Native)

**Files:**
- Delete: `Frontend/src/hooks/useCarryOver.ts`
- Modify: `Frontend/src/components/layout/AppLayout.tsx`, `Frontend/src/api/study.ts`

- [x] **Step 1:** `useCarryOver.ts`를 지우고 `AppLayout`의 import·호출·주석, `api/study.ts`의 `hasMissedTasks`와 주석을 지운다. `useOverdueTargets`(지난 목표일 창)는 그대로 둔다.
- [x] **Step 2:** `Frontend/src`에서 `useCarryOver|hasMissedTasks`를 검색해 0건인지, "이월"을 말하는 주석(`libs/date.ts` 등)이 사실과 맞는지 확인한다.
- [x] **Step 3: 확인·커밋** — `npm test`, `npm run build`, `npm run lint`, `npm run format:check` → `refactor: 앱을 열 때 하던 이월 제거`

### Task 5: 개발 프로젝트 반영·확인·문서 (Native ☁️)

**Files:** `Frontend/src/interfaces/database.ts`(생성), `SERVICE_FLOW.md`, `CLAUDE.md`, `LOCAL_DEV.md`, `DEPLOY.md`, `docs/superpowers/specs/2026-11-13-study-time-heatmap-design.md`(C1에 구현됨 표시), `docs/superpowers/plans/2026-10-27-roadmap.md`, `History/2026-12-01-새벽-재분배-배치.md`

- [x] **Step 1:** 사용자에게 아래 ☁️ 작업을 한 번에 설명하고 승인을 받는다: 함수 비밀 값 추가, `db push`, `gen:types`, 함수 3개 배포, Vault 값 2개 입력, 테스트 계정의 시간대·데이터를 잠시 바꾸는 확인.
- [x] **Step 2: 비밀 값** — `supabase/functions/.env`에 `DAWN_REPLAN_SECRET`이 없으면 32바이트 무작위 값(base64url)을 화면 출력 없이 덧붙인다. 그 한 줄만 담은 임시 파일(스크래치패드)로 `npx supabase secrets set --env-file <임시 파일>`을 하고 지운다(다른 비밀 값을 덮지 않는다).
- [x] **Step 3:** `npm test` 통과 → `npm run db:push`(새 마이그레이션 2개인지 확인) → `npm run gen:types`로 `database.ts`를 갱신하고 `last_replanned_on`·새 함수가 보이는지, `Frontend` 빌드가 되는지 확인해 커밋.
- [x] **Step 4:** `npx supabase functions deploy chat plan-generator dawn-replan --use-api`.
- [x] **Step 5: Vault** — 스크래치패드에 `vault.create_secret(<값>, <이름>)` 두 문장(주소 `https://<개발 ref>.supabase.co/functions/v1/dawn-replan`, 비밀 값은 `.env`에서)을 스크립트로 만들어 `npx supabase db query --linked --file <파일>`로 실행하고 파일을 지운다. 값은 출력하지 않는다.
- [x] **Step 6: 확인** (결과만 History에 적고 id·값은 적지 않는다)
  1. 머리말 없이·틀린 값으로 호출 → 401.
  2. `has_function_privilege`: `replace_daily_tasks_for_user`는 `anon`·`authenticated` false, `service_role` true. `replace_daily_tasks`는 `authenticated` true.
  3. `begin; set local role service_role; …; rollback;` 안에서 사용자 A로 `replace_daily_tasks_for_user`를 부르며 사용자 B의 교재 줄을 넣으면 0줄이다(`rollback`으로 끝나는지 확인한 뒤 실행).
  4. 낮 시간에 올바른 값으로 호출 → 실제 사용자는 `due`에 들지 않는다.
  5. 테스트 계정(검증용): 지금 현지 시각이 2시인 `Etc/GMT` 시간대(이름의 부호가 반대다)를 고르되 현지 날짜가 서울 공부 날짜와 같은지 확인한다. 그 시간대로 바꾸고 `last_replanned_on`을 비운 뒤(교재·시험일·지난 `pending`이 없으면 시험용으로 넣는다) 호출 → 지난 `pending`이 `skipped`, 오늘부터 다시 나뉨, `done`·`partial` 그대로, `last_replanned_on` 갱신. 다시 호출하면 `due: 0`. 시간대를 되돌리고 시험용 줄을 지운다.
  6. `select jobname, schedule from cron.job` → `dawn-replan`, `10 * * * *`.
  7. (남음, 사용자가 할 일) 사용자 브라우저: 공부 설정에서 저장하면 분량이 다시 나뉜다. 탭 두 개를 열고 한쪽에서 공부 설정을 저장한 뒤 다른 쪽의 옛 분량을 체크하면 실패 안내와 함께 새 분량이 보인다. 앱을 열 때 `plan-generator`를 부르지 않는다.
- [x] **Step 7: 문서** — SERVICE_FLOW(2.1의 이월 문장, 4.2, 하루 경계, 6장 재분배 시점), CLAUDE.md(Edge Functions에 `dawn-replan`, `plan-generator` 설명, "아직 없다" 문장), LOCAL_DEV(비밀 값·Vault 넣는 법, 확인 방법), DEPLOY(첫 운영 배포 때 Vault 두 값과 함수 비밀 값이 필수이고 빠지면 어떻게 되는지), 묶음 C1 설계, 로드맵, History.
- [x] **Step 8: 계획 범위 최종 리뷰** — task-reviewer와 code-reviewer에게 같은 diff(`develop..feature/dawn_replan`)를 맡기고, 지적은 한 번에 고쳐 범위 재리뷰한다.
- [x] **Step 9: 커밋** — `docs: 새벽 재분배 문서 반영`
- [ ] **Step 10: 다음 날 아침 확인** — (`cron.job_run_details` 실행과 `net._http_response` 200은 2026-12-09에 확인 완료) 함수 로그의 `dawn_replan` 요약, 실제 사용자의 `last_replanned_on`이 그날 공부 날짜인지, 전날 못 끝낸 분량이 다시 나뉘었는지. History에 적고, 어긋나면 원인을 찾는다.
