# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

사용자와의 대화와 문서는 한국어로 작성한다.

## 프로젝트 개요

**보건직 공무원 시험 관리 Agent** — 보건직 공무원 수험생의 학습을 관리하는 앱. 최종 목표는 시험 합격이며 과목은 국어/영어/공중보건/보건행정 4개다.

주요 기능:
1. **매일 알림**: 정해진 시간(예: 오전 9시)에 카카오톡 또는 PWA 푸시로 '오늘 해야 할 공부 분량'과 응원 메시지 발송
2. **교재 분량 계획**: 보유 교재를 등록하면 시험일까지 날짜별 분량을 나누고 진척률 추적
3. **목표·코치**: 최종 목표(합격) + 단기 목표 설정, 과목별 진도·학습법에 대한 코치 QnA 채팅
4. **학습 기록·대시보드**: 그날 공부한 분량을 채팅으로 보내면 진척률 정리, 모의고사 점수 등록 시 성적 변화 추이를 대시보드로 표시

카카오 로그인, 공부 설정(교재·시험일)과 계획 분배, 오늘의 분량 체크가 동작한다. `chat`은 학습 기록·순공시간·잘 맞은 방법 저장·질문(공부법 지식 근거)·사용법을 처리하고, 공부 설정에 과목별 공부법 탭이 있다. 채팅으로 교재를 추가하면 확인 칩(응/아니)을 거쳐 저장하고 바로 다시 나눈다. 교재별 목표 완독일도 채팅으로 정하면 확인 칩을 거쳐 저장하고 그 교재는 내일부터 다시 나눈다. 그날 처음 채팅방을 열면 코치 첫 메시지를 남기고, 연달아 보낸 글은 묶어 한 번 답하며, 공부를 마치는 말에는 마무리 칩을 단다. 일정 조정은 안내만 한다. 새벽 재분배(`dawn-replan`)가 사용자 시간대 새벽 2~3시대에 계획을 다시 나누고(개발 프로젝트에만 켬), 아침 알림(`daily-briefing`)은 아직 없다.

관련 문서:
- [SERVICE_FLOW.md](SERVICE_FLOW.md) — 로그인부터 채팅 코칭·분량 조정·교재 추가까지의 서비스 흐름. 기능 작업 전에 확인한다.
- [LOCAL_DEV.md](LOCAL_DEV.md) — 로컬 실행·빌드 확인, 자주 나는 문제
- [DEPLOY.md](DEPLOY.md) — push 기반 자동 배포 설정 (Vercel + GitHub Actions → Supabase)
- [DESIGN.md](DESIGN.md) — 화면 구성, 레이아웃, 색상 토큰, 컴포넌트 규칙. UI 작업 전에 확인한다.
- [CONVENTIONS.md](CONVENTIONS.md) — 코드 작성 규칙(이름, 포맷, import, api·훅·컴포넌트 패턴, Edge Function, SQL, Git). 코드를 쓰거나 리뷰하기 전에 확인한다.

서비스 흐름은 SERVICE_FLOW.md에, 화면 구성은 DESIGN.md에 정의한다. 개발 순서와 단계별 계획은 [docs/superpowers/plans/](docs/superpowers/plans/2026-10-27-roadmap.md)에 둔다.

## 작업 방식

- 계획과 구현은 따로 한다. 계획을 세운 뒤 구현은 사용자가 시작하라고 할 때 시작한다.
- 작업은 `develop`에서 딴 `feature/<snake_case_이름>` 브랜치에서 한다. `develop`에 직접 커밋하지 않는다. 지금 브랜치가 `develop`이나 `main`이면, 파일을 고치기 전에 사용자에게 브랜치 이름을 묻고 만든다.
- 변경이 생기면 작업 단위(계획 수립, 계획의 Task 하나 등)가 끝날 때 그 feature 브랜치에 커밋한다. push와 `develop` 병합은 사용자가 요청할 때만 한다.
- 커밋 메시지와 PR 본문에 `Co-Authored-By: Claude …` 같은 Claude 표시 줄을 넣지 않는다.
- 계획에서 "Subagent + 리뷰"로 정한 Task는 [.claude/agents/](.claude/agents/)의 `implementer`(구현)에게 맡기고, 리뷰는 `task-reviewer`(요구사항·절차·보안)와 `code-reviewer`(성능·로직·스타일)에게 같은 diff로 동시에 맡긴다. 메인 세션은 지시서·보고서·diff 파일로 일을 주고받고, 클라우드 작업과 History 기록은 직접 한다.

## 작업 기록

계획 수립·변경, 계획 Task 완료, 설계 결정, 클라우드 작업, 문제 해결을 할 때마다 [History/](History/README.md)에 기록을 남긴다. 무엇을 어떻게 했는지, 어떤 상황을 고려해 어떻게 풀었는지, 무엇을 제안해 사용자가 무엇을 결정했는지를 적는다. 형식과 규칙은 History/README.md를 따르고, 새 파일을 만들면 그 목록에 추가한다. 서브에이전트가 구현한 작업도 메인 세션이 리뷰 결과까지 포함해 기록한다.

브랜치: feature 브랜치를 `develop`에 병합하고, `develop`을 `main`에 병합·push하면 운영 배포된다. `Backend/supabase/**` 변경이 `main`에 들어가면 마이그레이션과 Edge Functions가 자동 배포되므로, 이미 배포된 마이그레이션 파일은 수정하지 않는다.

## 구조

```
Frontend/src/
  pages/        라우트 단위 화면 (기본 화면은 ChatPage)
  components/   재사용 UI (layout/AppLayout: 헤더 + 사이드바)
  interfaces/   도메인 타입·API 요청/응답 계약 (DB 컬럼명 snake_case 그대로)
  api/          Supabase 테이블 조회, Edge Function 호출
  hooks/        api를 감싼 상태 관리 훅 (예: useChat)
  libs/         Supabase 클라이언트, 상수
Backend/
  supabase/migrations/        DB 스키마 (SQL)
  supabase/functions/<name>/  Edge Function (Deno), 함수마다 deno.json
  supabase/functions/_shared/ 함수 공용 모듈 (배포 대상 아님)
  supabase/seed.sql           db reset 시 로컬 시드
  scripts/                    Node 기반 스크립트 (tsx): LLM 실험, Mock 공부 데이터 SQL, 계획 미리보기, 공부법 내용 마이그레이션
```

Frontend 의존 방향은 `pages → hooks → api → libs`이고, 타입은 `interfaces`에서 가져온다. 페이지에서 Supabase를 직접 호출하지 않는다.

스타일은 Tailwind CSS v4 유틸리티 클래스로 작성한다. 색상은 DESIGN.md의 토큰(`bg-surface`, `text-muted`, `bg-accent` 등)만 쓰고, 규칙은 DESIGN.md의 "라이브러리·도구"를 따른다.

### 데이터 흐름

- 프론트엔드는 `@supabase/supabase-js`로 DB에 직접 접근하고, 모든 테이블은 `user_id = auth.uid()` RLS로 보호된다. LLM 호출과 알림 발송처럼 비밀 키가 필요한 작업만 Edge Function을 거친다.
- Edge Functions:
  - `chat` — 채팅 단일 엔드포인트. LLM으로 메시지를 분석해(결과는 `chat/analysis.ts`가 검증) 학습 기록 보고면 `study_logs`에 저장하고 DB 함수 `report_progress`로 진도와 그날 분량 상태를 반영한다(계획은 다시 나누지 않는다). 순공시간은 `record_study_time`으로 `study_time`에 저장한다. 잘 맞은 공부 방식을 말하면 intent와 상관없이 `study_tips`에 저장한다. 질문이면 DB에서 모은 공부 현황과 필요한 공부법(`study_methods`, 원본은 `docs/study-methods`)·잘 맞은 방법으로 코치 답변을 생성한다. 교재 추가는 받아 둔 초안을 코치 메시지의 `chat_messages.action`에 붙여 되묻기 → 확인 칩 → 저장(`books`) → 재분배(`_shared/replan.ts`)로 하고, 초안 로직은 `chat/bookDraft.ts`다. 교재별 목표 완독일은 `book_target` 의도로 받아 되묻기 → 확인 칩 → `books.round_targets` 저장 → 그 교재는 내일부터 재분배(`_shared/replan.ts`의 `fromTomorrowBookIds`, 다른 교재는 평소 재분배와 같아 오늘 미진행 줄도 다시 만들어진다)로 하고, 흐름 판단은 `chat/bookTarget.ts`의 순수 함수 `planTargetReply`다(목록에 없는 교재면 교재 추가 흐름으로 넘기고 저장할 때 목표일을 함께 넣는다). `action` 종류는 `book_add`·`book_target`·`wrap_up`(마무리 칩)·`study_time_ask`·`time_available_ask`(`chat/actions.ts`)이고, 마지막 코치 메시지의 종류를 분석 프롬프트(`chat/analysisPrompt.ts`)에 알려 짧은 답("4시간")을 맥락대로 읽는다. 칩 선택은 요청의 `choice`로 오고 분석 없이 처리한다(마무리 문구는 `chat/wrapUp.ts`). 요청은 글·칩 두 종류(`chat/request.ts`)다. 하루 첫 메시지는 `chat`을 거치지 않고 화면이 바로 만들어(`Frontend/src/libs/welcome.ts`) DB 함수 `insert_first_message`로 저장하며, 오늘 분량이 있는 날에는 "주어진 분량은 최소 분량"이라는 안내를 함께 넣는다. 글은 먼저 저장하고 그날 처리 안 한(`handled_at` null) 사용자 글을 묶어 분석하며, `claim_user_messages`가 사용자별 잠금으로 더 새 글이 있으면 이 요청을 밀어내(`superseded`) 답은 한 번만 나간다(분석 실패는 `discard_user_message`). GPT 호출은 메시지당 분석 1번 + 답변 1번까지이고, 칩·사용법·교재 추가·목표일·순공시간만·하루 메시지 상한(100개)은 정해진 문구로 답한다. OpenAI 호출은 `chat/llm.ts`, DB는 `chat/db.ts`에만 있고 나머지는 테스트하는 순수 모듈이다. 요청/응답 형식은 [interfaces/chat.ts](Frontend/src/interfaces/chat.ts)의 `ChatRequest`/`ChatResponse`를 따른다. 답변 GPT를 부르는 경로만 줄 단위 JSON 스트림(`application/x-ndjson`, `delta` 조각 → 저장된 메시지를 담은 `done`, `chat/stream.ts`)으로 답하고, 화면이 끊겨도 서버는 답을 끝까지 저장한다(`EdgeRuntime.waitUntil`, 조각 사이 15초 유휴 마감). 그 밖의 경로는 JSON 한 번이다. 화면은 글 보내기만 `fetch`로 스트림을 읽고(`Frontend/src/libs/chatStream.ts`), 칩은 `functions.invoke`다. 요청마다 단계별 시간을 한 줄 로그(`{"call":"timing",…}`, `chat/timing.ts`)로 남기며 사용자 글은 넣지 않는다. 분석 호출의 모델·생각 수준은 `llm.ts`의 `ANALYZE_MODEL`·`ANALYZE_REASONING_EFFORT`이고 `npm run analyze:compare`(합성 문장 비교, 비용 듦)로 정한다.
  - `plan-generator` — `profiles.exam_date` 전날까지 교재별 남은 분량(목표 회독까지)을 나눠 `daily_tasks`를 다시 만든다. 나누는 규칙(회독별 목표일, 하루 최소 분량, 마지막 주 상한)은 `_shared/plan.ts`, 읽고 나눠 넣는 본문은 `_shared/replan.ts`(`chat`도 채팅 교재 추가 뒤 같은 모듈을 부른다). 지우기·넣기는 DB 함수 `replace_daily_tasks`(서버 전용 길은 `replace_daily_tasks_for_user`)가 한 트랜잭션으로 하고 사용자별 잠금으로 겹친 호출을 순서대로 돌린다. 본문은 내부 함수 `private.replace_daily_tasks_impl` 하나다. 공부 설정에서 교재 추가·삭제, 진도 수정, 시험일 변경 뒤에는 반드시 호출한다. 체크·채팅 완료 보고로 진도가 바뀔 때는 부르지 않고, 다음 계획은 새벽 재분배(`dawn-replan`)에서 맞춰진다. 응답은 [interfaces/plan.ts](Frontend/src/interfaces/plan.ts)의 `PlanResponse`.
  - `dawn-replan` — pg_cron이 매시 10분(UTC)에 pg_net으로 부른다. 요청 머리말 `x-dawn-replan-secret`을 함수 비밀 값(`DAWN_REPLAN_SECRET`)과 견줘(SHA-256 요약 전체 비교, `secret.ts`) 다르거나 비어 있으면 DB를 읽지 않고 401이다. 맞으면 서비스 권한으로 `profiles`를 읽어 지금이 그 사용자 시간대로 2시대 또는 3시대이고 `last_replanned_on`이 오늘 공부 날짜보다 이전인 사용자만 골라(`due.ts`) 한 명씩 차례로 `_shared/replan.ts`를 `{ writer: "service" }`로 부르고, 성공하면 `profiles.last_replanned_on`을 갱신한다(`run.ts`). 한 사용자가 실패하면 표시하지 않아 그 시간대의 3시대에 한 번 더 시도한다. 요약을 한 줄 로그(`{"call":"dawn_replan",…}`)로 남기고 사용자 id는 넣지 않는다. 함수 주소와 비밀 값은 Vault의 `dawn_replan_url`·`dawn_replan_secret`에서 읽어 둘 중 하나라도 없으면 예약이 아무것도 하지 않는다(프로젝트마다 한 번 넣는다, [LOCAL_DEV](LOCAL_DEV.md)·[DEPLOY](DEPLOY.md)).
  - `daily-briefing` — pg_cron이 `profiles.notify_time`에 호출하며, 오늘의 `daily_tasks`로 응원 메시지를 만들어 PWA 푸시(`push_subscriptions`) 또는 카카오톡으로 보낸다. 보낸 메시지는 채팅에도 남긴다. (cron 등록은 아직 안 됨)
- LLM은 OpenAI Responses API(`client.responses.create`)를 사용하며 프롬프트는 한국어로 쓴다. Edge Function에서는 `_shared/openai.ts`의 클라이언트를 쓴다.
- 코치 답변·알림·화면 문구의 말투는 [docs/coach/coach-tone.md](docs/coach/coach-tone.md)를, 과목별 공부법은 [docs/study-methods/](docs/study-methods/README.md)를 원본으로 삼는다. 프롬프트나 화면 문구를 쓰기 전에 확인한다.

### 꼭 맞춰야 하는 것

- 공부 하루는 새벽 2시에 시작한다(자정~2시 기록·체크·채팅은 전날). 서버 `_shared/date.ts`와 화면 `libs/date.ts`의 `DAY_START_HOUR`가 같아야 하고, "오늘"은 서버 `studyDayKey`·화면 `todayKey`로만 구한다([SERVICE_FLOW 하루 경계](SERVICE_FLOW.md#하루-경계-새벽-2시)).
- 과목 값은 DB enum `public.subject`(`korean`, `english`, `public_health`, `health_admin`), [Frontend/src/interfaces/subject.ts](Frontend/src/interfaces/subject.ts), [Backend/supabase/functions/_shared/subjects.ts](Backend/supabase/functions/_shared/subjects.ts)가 일치해야 한다.
- `interfaces/`의 도메인 타입은 DB 컬럼과 맞춰 둔다. `npm run gen:types`로 `interfaces/database.ts`가 생기면 그 타입을 기준으로 삼는다.
- 스키마 변경은 `npx supabase migration new <이름>`으로 새 마이그레이션을 추가한다. 개발 프로젝트에 `db push`하기 전인 초기 스키마 초안은 직접 수정해도 된다.

## 명령어

Frontend (`Frontend/`):
```bash
npm run dev       # 개발 서버 http://localhost:5173
npm run build     # tsc -b 타입 체크 + vite build (+ PWA 서비스워커)
npm run lint      # oxlint
npm run format    # Prettier로 포맷 (format:check는 확인만)
npm test          # Vitest (libs/ 순수 함수 테스트)
```

Backend (`Backend/`). 개발은 Docker 없이 클라우드의 개발용 Supabase 프로젝트를 쓴다(`npx supabase link` 필요, [LOCAL_DEV.md](LOCAL_DEV.md)):
```bash
npm run db:push            # 마이그레이션 → 개발 프로젝트 DB
npm run functions:deploy   # Edge Functions 배포
npm run secrets:set        # supabase/functions/.env → 함수 비밀 값
npm run gen:types          # DB 타입 → Frontend/src/interfaces/database.ts
npm run llm-test           # OpenAI 호출 실험
npm test                   # Edge Function 순수 로직 테스트 (deno test)
npm run plan:preview       # Mock JSON으로 계획 미리보기 (DB 없음, LOCAL_DEV.md "Mock 공부 데이터")
npm run analyze:compare    # chat 분석 호출을 모델·생각 수준별로 비교 (실제 OpenAI 호출, 비용 듦, LOCAL_DEV.md)
npm run methods:migration  # docs/study-methods 문서 → 공부법 내용 마이그레이션 SQL (형식이 틀리면 오류, docs/study-methods/README.md "앱 반영")
npm run mock:sql -- <USER_ID>  # Mock 데이터를 한 사용자에게 넣는 SQL (개발 프로젝트 전용)
```
`db push`·`functions deploy`·`secrets set`은 클라우드를 바꾸므로 사용자가 요청할 때만 실행한다. Docker 로컬 Supabase용 `start`/`stop`/`db:reset`/`functions:serve`/`gen:types:local`도 남아 있다.

Frontend는 Vitest로 `libs/` 순수 함수만 테스트한다(`libs/<이름>.test.ts`). 컴포넌트·DOM 테스트는 아직 없다. OpenAI·Supabase를 import하는 파일은 테스트에서 불러오지 않도록 순수 로직을 따로 둔다(예: `_shared/plan.ts`, `libs/dashboard.ts`).
