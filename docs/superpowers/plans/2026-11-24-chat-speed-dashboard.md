# 채팅 답변 속도 + 대시보드 연결 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `chat`의 단계별 시간을 재고 GPT 답변을 쓰는 대로 화면에 흘려보내며(C), 대시보드는 계산을 테스트로 고정하고 실제 데이터로 확인한 뒤 잔디 칸 누르기와 모의고사 점수 추이를 넣는다(3단계).

**Architecture:**
- 시간 재기: `chat/timing.ts`(순수 모듈)가 단계별 경과 시간을 모아 한 줄 JSON 로그로 남긴다. 사용자 원문은 로그에 넣지 않는다.
- 스트리밍: GPT 답변이 필요한 경로만 줄 단위 JSON(NDJSON) 스트림으로 답하고, 그 밖의 경로는 지금처럼 JSON 한 번이다. 서버는 화면 연결이 끊겨도 답변을 끝까지 받아 저장한다. 화면은 흘러나온 글을 대기 말풍선에 보이다가 `done`의 저장된 메시지로 교체한다.
- 대시보드: `hooks/useDashboard.ts`의 계산 함수를 `libs/dashboard.ts`로 옮겨 Vitest로 테스트한다. 잔디 칸은 버튼이 되어 눌러서 고르고, 점수 추이는 기존 `ScoreTrendChart`를 대시보드에서 다시 쓴다.

**Tech Stack:** Supabase Edge Functions(Deno) · OpenAI Responses API(`stream: true`) · React 19 + Tailwind v4 · Deno test · Vitest(새로 도입)

**Spec:** [채팅 답변 속도 + 대시보드 연결 설계](../specs/2026-11-24-chat-speed-dashboard-design.md)

## 이 계획에서 정한 것 (설계가 만드는 사람에게 맡긴 것)

| 항목 | 결정 |
|---|---|
| 측정 단계 이름 | `load`(프로필·교재·마지막 메시지 등 처음 조회) · `insert`(사용자 메시지 저장) · `bundle`(묶음 조회) · `analyze`(분석 GPT) · `claim` · `save`(기록·순공시간·잘 맞은 방법 저장) · `context`(답변 문맥·공부법 조회) · `reply`(답변 GPT, 스트리밍이면 끝까지) · `first_delta`(스트리밍일 때 첫 글자까지, 요청 시작 기준) · `store`(코치 메시지 저장). 없는 단계는 로그에서 뺀다 |
| 측정 로그 모양 | 한 줄 JSON `{"call":"timing","path":"…","total":ms,"stages":{"analyze":ms,…}}`. `path`는 `reply`(GPT 답변) · `fixed`(정해진 문구) · `chip`(칩·확답) · `limit`(하루 상한) · `superseded`(밀림) · `failed`(실패). 원문·과목·숫자 같은 사용자 데이터는 넣지 않는다 |
| 스트림 형식 | 응답 `Content-Type: application/x-ndjson`, 줄마다 JSON 하나. `{"type":"delta","text":string}`(GPT가 새로 만든 글 조각) · `{"type":"done","response":ChatResponse}`(저장된 사용자·코치 메시지와 플래그). 스트림이 아닌 응답은 지금처럼 `application/json` |
| 스트림을 쓰는 경로 | claim 뒤 `buildReply`가 **답변 GPT를 부르게 되는** 경우만. 정해진 문구·칩·하루 상한·밀림·400·401·500·502는 JSON 한 번 |
| 스트림 끊김 | 서버는 `send` 실패를 삼키고 GPT 수신·저장을 끝까지 한다(`forwardDeltas`). 화면은 글을 되돌리지 않고 그날 채팅을 다시 불러온다. 스트림 시작 전 실패는 지금처럼 글을 되돌린다 |
| 화면의 스트림 호출 | `supabase.functions.invoke`는 스트림을 못 받으므로 함수 URL에 `fetch`(Authorization: 세션 access token, `apikey` 헤더). 401은 로그아웃, 400은 `InvalidContentError`, 응답이 `application/json`이면 지금 처리 그대로 |
| 대기 말풍선과 스트림 | 말풍선은 지금처럼 `PENDING_REPLY_ID` 하나. 요청별로 받은 글을 따로 쌓고(`seq → text`), 말풍선에는 **가장 최근에 글을 보낸 스트림**의 글을 보인다(→ Ruling 8과 최종 리뷰로 '진행 중인 가장 큰 seq'의 글, 그 seq에 아직 글이 없으면 `답변을 쓰고 있어요…`로 바꿈). `done`을 받은 요청의 글은 지운다 |
| Vitest | `vitest`를 Frontend devDependency로 추가(Vite 8과 맞는 버전을 확인해서 고른다), `npm test` = `vitest run`. 컴포넌트·DOM 테스트 없이 `libs/**/*.test.ts` 순수 함수만 |
| 대시보드 계산 위치 | `libs/dashboard.ts`로 `buildHeat`·`heatDay`·`countStreak`·`buildWeekly`·`buildSubjects`와 새 `heatDayLabel`을 옮긴다. 타입(`HeatDay` 등)도 함께 옮기고 `hooks/useDashboard.ts`는 조회와 조립만 한다 |
| 잔디 칸 선택 | 선택한 날짜는 `StudyHeatmap` 안의 상태. 칸은 `button`(`aria-pressed`), 선택한 칸은 `outline`(`accent`), 표시 줄은 칸 설명(`heatDayLabel`)을 그대로 보인다. `future` 칸은 버튼이 아니다 |
| 점수 추이 위치·형태 | Task 7 첫 단계에서 사용자에게 묻는다. 제안은 과목별 진도율 아래 새 영역에 과목 칩으로 고르는 꺾은선 |

## Global Constraints

- 문구는 한국어 해요체([coach-tone](../../coach/coach-tone.md)). 로그·코드 주석도 한국어.
- 메시지당 GPT 호출은 분석 1번 + 답변 1번까지, `reasoning: low`, 출력 상한(분석 1500·답변 2000), 재시도 없음, 답변 timeout 30초(스트리밍은 응답 헤더까지 30초 + 조각 사이 15초 유휴 마감, 전체 상한 없음(Task 9 결정))를 유지한다. 모델은 `gpt-5.6` 하나(분석 건너뛰기·작은 모델은 하지 않는다). **예외(2026-12-01 사용자 결정): 분석 호출의 `reasoning`만 Task 10a의 비교 결과로 낮출 수 있다.** 답변은 `low` 유지. **예외 2(2026-12-01 사용자 결정, Task 10a에서 `low` 유지가 나온 뒤): 분석 호출만 Task 10b 비교로 다른 모델을 쓸 수 있다.** 답변 모델은 `gpt-5.6` 유지.
- 스트리밍은 claim과 저장이 끝난 **뒤** 답변 GPT를 부를 때 시작한다. 저장 순서(학습 기록 → 순공시간 → 잘 맞은 방법)와 밀림 판단은 바뀌지 않는다. 마무리 질문·잘 맞은 방법 문장은 `done`의 코치 메시지에 붙는다.
- 정해진 문구·칩·밀림 응답의 모양(JSON 한 번)과 마이그레이션은 바뀌지 않는다. 이미 배포된 마이그레이션은 고치지 않는다.
- 로그(`console.log/error`)에 사용자 글·답변 원문을 남기지 않는다.
- Frontend 의존 방향 `pages → hooks → api → libs`, DESIGN.md 색 토큰만, 새 색 토큰 없음. 터치 영역 44px 이상(잔디 칸은 칸 크기상 예외, DESIGN.md에 적는다).
- "오늘"은 공부 날짜(새벽 2시 경계): 서버 `studyDayKey`, 화면 `todayKey`.
- ☁️ 단계(`functions deploy`, 개발 DB 읽기 SQL)는 개발 프로젝트에만, 배포는 실행 전에 사용자 승인. 사용자 UUID·키·원문은 파일·커밋·History에 적지 않는다.
- Task마다 `feature/dashboard_chat_speed`(2026-12-01 `feature/dashboard`에서 이름 변경)에 경로를 지정해 커밋한다. push는 사용자가 요청할 때만. 커밋에 Claude 표시 줄을 넣지 않는다(CLAUDE.md). History는 메인 세션이 새 파일 `History/2026-11-24-채팅속도-대시보드.md`에 Task별로 쌓고 History/README.md 목록에 추가한다.
- 범위 밖: 분석 건너뛰기, 모델 변경, 지난 날짜 학습 기록(F), 채팅 점수 입력(G), 어제 기록 묻기, 새벽 재분배·아침 알림, 대시보드 화면 재구성(영역 추가는 점수 추이 하나).

## Review Focus

1. **스트림 도중 화면이 끊긴다** — 서버는 코치 메시지를 끝까지 저장하고, 화면은 글을 되돌리지 않고 채팅을 다시 불러온다(되돌리면 같은 글이 두 번 처리된다) → Task 9 `forwardDeltas` 테스트 + Task 10 + Task 11 채팅 확인
2. **연달아 보낸 글에서 두 요청이 모두 스트림으로 답한다** — 한 요청의 글이 다른 요청의 글에 섞이지 않는다 → Task 10 `streamBuffers` 테스트
3. **스트림 글과 저장된 코치 메시지가 다르다**(잘 맞은 방법 문장·마무리 질문이 `done`에만 붙는다) — 화면은 항상 `done`으로 교체한다 → Task 9·10, Task 11 확인
4. **새벽 1시(공부 날짜 전날)에 대시보드를 본다** — 오늘 칸·연속 공부·이번주 시작이 공부 날짜 기준이다 → Task 4 경계 테스트 + Task 5
5. **점수가 없는 과목·점수 1개·소수 점수** — 대시보드 점수 추이가 안내 문구 또는 점 하나로 알맞게 보인다 → Task 7
6. **잔디 칸 선택**: 같은 칸 다시 누르기, 다른 칸, 미래 칸, 키보드(Enter/Space) → Task 6 `heatDayLabel` 테스트 + 확인

## 실행 방식

| Task | 방식 | 이유 |
|---|---|---|
| 1 | Subagent + 리뷰 | 순수 모듈 + `index.ts` 계측 |
| 2 | Native ☁️ | 배포와 사용자에게 하루 사용 부탁 |
| 3 | Native | 의존성 설치·스크립트·문서 |
| 4 | Subagent + 리뷰 | 계산 함수 이동 + 테스트 |
| 5 | Native ☁️ | 개발 DB 읽기 SQL과 비교(읽기 전용) |
| 6 | Subagent + 리뷰 | 화면 작업 |
| 7 | Native(질문) → Subagent + 리뷰 | 위치·형태는 사용자 결정 |
| 8 | Native | 측정 결과를 사용자에게 보이고 확인 |
| 9~10 | Subagent + 리뷰 | 서버 스트림, 화면 스트림 |
| 10a | Subagent + 리뷰 → Native(실행·결정) | 비교 스크립트는 구현자, OpenAI 호출 실행과 값 결정은 진행자 |
| 10b | Subagent + 리뷰 → Native(실행·결정) | 모델 비교 옵션·DB 동시 조회는 구현자, 실행·결정은 진행자 |
| 11 | Native ☁️ | 배포, 실제 채팅 확인, 문서 |
| 끝 | 계획 범위 리뷰(task-reviewer + code-reviewer, 같은 diff), 로드맵·History README 정리 | |

---

### Task 1: 단계별 시간 재기

**Files:**
- Create: `Backend/supabase/functions/chat/timing.ts`, `Backend/supabase/functions/chat/timing_test.ts`
- Modify: `Backend/supabase/functions/chat/index.ts`

**Interfaces:**
- Produces:
  - `type TimingPath = "reply" | "fixed" | "chip" | "limit" | "superseded" | "failed"`
  - `createTimer(now?: () => number): { mark(stage: string): void; report(path: TimingPath): TimingReport }` — `now` 기본값은 `performance.now`. `mark(stage)`는 직전 mark(처음엔 생성 시각)부터의 경과 ms를 그 단계에 **더한다**(같은 이름을 여러 번 부르면 합계). `report`는 `{ call: "timing", path, total, stages }`를 돌려주고 ms는 정수로 반올림한다
  - `TimingReport`(위 모양) — 로그로 `JSON.stringify`해 `console.log`

- [ ] **Step 1: 테스트** — `timing_test.ts`: ① 가짜 시계(0 → 120 → 150 → 400)로 `mark("load")`·`mark("analyze")`·`mark("save")`가 120·30·250, `total` 400 ② 같은 단계를 두 번 mark하면 더한다 ③ `report`의 키는 `call`·`path`·`total`·`stages`뿐이고 단계 이름 외의 값(문자열 원문 등)이 들어갈 자리가 없다 ④ 단계를 하나도 mark하지 않아도 `stages: {}`로 동작한다.
- [ ] **Step 2: 실패 확인** — `cd Backend; npm test` → `timing_test.ts` 실패.
- [ ] **Step 3: `createTimer` 구현** (`timing.ts`는 OpenAI·Supabase를 import하지 않는다).
- [ ] **Step 4: `index.ts` 계측** — `handleMessage` 한 요청에 타이머 하나를 만든다. 위 "측정 단계 이름" 표의 위치에서 `mark`하고, 요청이 끝나는 **모든 길**(JSON 응답 `return` 전, 예외로 500이 나는 `catch`)에서 `console.log(JSON.stringify(timer.report(path)))`를 한 번 남긴다. `path`는 표대로 정한다. 응답 내용과 호출 순서는 바꾸지 않는다. 한 곳에서 로그를 남기도록 끝나는 길을 모으는 방법은 만드는 사람이 정한다.
- [ ] **Step 5: 확인** — `npm test` 전부 통과, `npx deno check --no-lock --config supabase/functions/chat/deno.json supabase/functions/chat/index.ts` 오류 없음.
- [ ] **Step 6: 커밋** — `git add Backend/supabase/functions/chat/timing.ts Backend/supabase/functions/chat/timing_test.ts Backend/supabase/functions/chat/index.ts` → `feat: chat 단계별 시간 로그`

### Task 2: 시간 재기 배포 (Native ☁️)

- [ ] **Step 1:** `npm test` 통과를 확인하고 사용자 승인 뒤 `cd Backend; npx supabase functions deploy chat --use-api`.
- [ ] **Step 2:** 사용자에게 알린다: "지금부터 하루쯤 평소처럼 채팅을 써 주세요(학습 기록, 질문, 칩 등). Task 8에서 로그를 모아 보여 드립니다. 그동안 대시보드를 만듭니다."
- [ ] **Step 3:** 배포한 시각(KST)을 History에 적는다(측정 구간의 시작).

### Task 3: Frontend 테스트 도구 (Native)

**Files:**
- Modify: `Frontend/package.json`(+ lock), `CLAUDE.md`, `LOCAL_DEV.md`
- Create: `Frontend/src/libs/date.test.ts`(도구가 도는지 보는 첫 테스트, 이후 Task의 테스트와 함께 남긴다)

- [ ] **Step 1:** `cd Frontend; npm i -D vitest`로 Vite 8과 맞는 버전을 설치하고(안 맞으면 호환 버전 확인) `package.json`에 `"test": "vitest run"`을 더한다. 설정은 필요할 때만(Node 환경, `src/**/*.test.ts`).
- [ ] **Step 2:** `date.test.ts`에 새벽 2시 경계 테스트를 쓴다: `studyDayKey`가 `2026-11-14T01:59:59+09:00`이면 `2026-11-13`, `02:00:00+09:00`이면 `2026-11-14`; `dayRange("2026-11-14")`가 `["2026-11-14T02:00:00+09:00", "2026-11-15T02:00:00+09:00"]`. 실패를 먼저 확인할 필요는 없다(이미 구현돼 있는 동작을 고정).
- [ ] **Step 3:** `npm test` 통과, `npm run build`·`npm run lint`·`npm run format:check` 통과(테스트 파일이 `tsc -b`에 걸리면 tsconfig 제외 또는 포함 방식을 정한다).
- [ ] **Step 4:** 문서 — CLAUDE.md 명령어에 `npm test    # Vitest (순수 함수 테스트)`를 더하고 "Frontend 테스트 도구는 아직 없다…" 문장을 "Frontend는 Vitest로 `libs/` 순수 함수만 테스트한다. 컴포넌트 테스트는 아직 없다."로 바꾼다. LOCAL_DEV.md에도 실행 방법을 적는다.
- [ ] **Step 5: 커밋** — `chore: Frontend 테스트 도구(Vitest) 도입`

### Task 4: 대시보드 계산 함수 분리와 테스트

**Files:**
- Create: `Frontend/src/libs/dashboard.ts`, `Frontend/src/libs/dashboard.test.ts`
- Modify: `Frontend/src/hooks/useDashboard.ts`(+ 타입을 import하는 `components/dashboard/*`, `pages/DashboardPage.tsx`)

**Interfaces:**
- Produces(`libs/dashboard.ts`가 export): `HEATMAP_WEEKS`, `STREAK_MAX_DAYS`, 타입 `HeatLevel`·`HeatDay`·`WeeklyGoal`·`SubjectProgress`·`DashboardData`, 함수 `buildHeat(start, today, tasks, studied, studyTime)`, `heatDay(date, minutes, tasks, studied)`, `countStreak(heat, today, studiedDates, start)`, `buildWeekly(tasks)`, `buildSubjects(books)`. 이름·인자·동작은 지금 `useDashboard.ts`와 같다(**동작 변경 없이 옮기기**)
- Consumes: `libs/date.ts`, `libs/books.ts`, `libs/studyTime.ts`, `libs/subjects.ts`

- [ ] **Step 1: 테스트(현재 동작 고정)** — `dashboard.test.ts`:
  - `heatDay`: 순공시간 있으면 `time`(단계는 `studyTimeLevel`), 없고 `done`·`partial` 진행률 > 0이면 `dot`과 `percent`(예: done 1 + partial 1 → 2개 중 1.5 → 75), 진행률 0이고 `studied`면 `dot`·`percent: null`, 그 밖은 `empty`.
  - `buildHeat`: 오늘 뒤 날짜는 `future`, 길이는 `HEATMAP_WEEKS × 7`.
  - `countStreak`: ① 오늘 기록 있음 ② 오늘 비고 어제까지 이어짐 ③ 오늘·어제 모두 비면 0 ④ 잔디 첫날을 넘어 `studiedDates`로 이어지는 경우 ⑤ 365일 상한 ⑥ **새벽 경계: `today`를 공부 날짜(전날)로 넘겼을 때 그 날짜 기준으로 센다**.
  - `buildWeekly`: 같은 과목의 서로 다른 단위는 더하지 않고 단위마다 센다(예: 회차 10 · Day 7), 분량 없는 과목은 빠진다.
  - `buildSubjects`: 목표 회독 기준 진도율 반올림, 교재 없는 과목은 `hasBooks: false`·0%, 다 끝낸 교재는 `remaining`에서 빠진다.
- [ ] **Step 2:** 테스트를 먼저 현재 `useDashboard.ts`의 함수로 돌려 보지 못하므로(옮기기 전엔 import 불가), Step 3 직후 통과를 확인한다. 통과하지 않는 테스트가 있으면 코드가 아니라 **그 동작이 맞는지**를 따져 진행자에게 보고한다(D1 후보).
- [ ] **Step 3:** 함수·타입을 `libs/dashboard.ts`로 옮기고 `useDashboard.ts`는 조회(`Promise.all`)와 조립만 남긴다. import 경로를 맞춘다.
- [ ] **Step 4: 확인** — `npm test`, `npm run build`, `npm run lint`, `npm run format:check`.
- [ ] **Step 5: 커밋** — `refactor: 대시보드 계산을 libs/dashboard로 옮기고 테스트 추가`

### Task 5: 실제 데이터로 계산 확인 (Native ☁️, 읽기 전용)

**Files:** 필요하면 `Frontend/src/libs/dashboard.ts`·`dashboard.test.ts`(틀린 곳을 고칠 때만)

- [ ] **Step 1:** MCP `execute_sql`(SELECT만)로 개발 DB의 한 사용자 데이터를 읽는다: `study_time`·`study_logs`의 날짜, `daily_tasks`(최근 20주 + 이번 주), `books`. 사용자 id는 파일에 적지 않는다.
- [ ] **Step 2:** 읽은 행을 스크래치패드 JSON으로 저장하고, Task 4의 순수 함수(`buildHeat`·`countStreak`·`buildWeekly`·`buildSubjects`)로 계산한 값과 **SQL 집계**(잔디 칸별 합계, 연속 일수, 이번 주 단위별 합계·완료 수, 과목별 진도율)를 비교한다. 새벽 2시 경계(오늘·이번 주 시작)는 `todayKey`를 바꿔 가며 같이 확인한다.
- [ ] **Step 3:** 맞은 것·틀린 것을 History에 적는다. 틀린 계산은 원인을 찾아 고치고 같은 입력을 테스트로 더한다(수정 크기가 크거나 설계가 필요하면 사용자에게 묻는다).
- [ ] **Step 4: 커밋** — 고친 게 있으면 `fix: 대시보드 <무엇> 계산 바로잡기`, 없으면 History 기록만(마지막 문서 커밋에 포함).

### Task 6: 잔디 칸 누르기

**Files:**
- Modify: `Frontend/src/components/dashboard/StudyHeatmap.tsx`, `Frontend/src/libs/dashboard.ts`(+`dashboard.test.ts`), `DESIGN.md`

**Interfaces:**
- Produces: `heatDayLabel(day: HeatDay): string | undefined` in `libs/dashboard.ts` — 지금 `StudyHeatmap`의 `dayLabel` 문구와 같다(`future`는 undefined). `11월 13일 · 순공 3시간 20분`, `11월 13일 · 순공시간 안 적음, 분량 75%`, `… 안 적음, 공부 기록 있음`, `11월 13일 · 기록 없음`
- Consumes: `formatMonthDay`(`libs/date.ts`), `formatMinutes`(`libs/studyTime.ts`)

- [ ] **Step 1: 테스트** — `heatDayLabel`의 다섯 경우(time·dot%·dot 기록만·empty·future)를 위 문구 그대로 단언한다.
- [ ] **Step 2: 실패 확인** — `npm test`.
- [ ] **Step 3:** `heatDayLabel`을 `libs/dashboard.ts`에 두고 `StudyHeatmap`이 쓰게 한다.
- [ ] **Step 4:** `StudyHeatmap`의 칸을 `button`으로 바꾼다(`future`는 지금처럼 `span`, 누를 수 없음). 선택한 날짜를 컴포넌트 상태로 두고, 칸을 누르면 선택하고 같은 칸을 다시 누르면 해제하며 다른 칸을 누르면 바뀐다. 선택한 칸은 `outline`(`accent`), `aria-pressed`, `aria-label`은 지금처럼 칸 설명. 잔디 바로 아래(범례 위)에 선택한 날의 `heatDayLabel`을 한 줄로 보인다(선택이 없으면 줄 높이를 비워 두어 아래 내용이 밀리지 않게 한다). `title`은 마우스를 올릴 때를 위해 그대로 둔다.
- [ ] **Step 5:** DESIGN.md 대시보드 "공부 잔디"에 칸 누르기를 적고, "터치 영역" 규칙에 잔디 칸 예외를 더한다.
- [ ] **Step 6: 확인** — `npm test`, `npm run build`, `npm run lint`, `npm run format:check`. 눈으로 보는 확인은 Task 11.
- [ ] **Step 7: 커밋** — `feat: 잔디 칸을 눌러 그날 공부 시간 보기`

### Task 7: 대시보드 모의고사 점수 추이

**Files:**
- Modify: `Frontend/src/hooks/useDashboard.ts`(또는 새 훅), `Frontend/src/pages/DashboardPage.tsx`, `DESIGN.md`
- Maybe: `Frontend/src/components/settings/ScoreTrendChart.tsx`(재사용, 위치 이동은 만드는 사람이 정한다)

- [ ] **Step 1 (Native): 사용자에게 묻는다** — 점수 추이의 위치와 형태. 질문 예: "점수 추이를 과목별 진도율 아래 새 영역에 둘까요? 과목 칩(국어/영어/공중보건/보건행정)으로 한 과목씩 꺾은선으로 보여 주고, 점수가 없으면 공부 설정 '시험 점수'로 가는 안내를 보입니다(추천)." 답에 따라 아래를 조정한다.
- [ ] **Step 2:** 점수 데이터는 `fetchMockExams()`(`api/exams.ts`)를 대시보드가 읽는다(읽기만, `useMockExams`의 추가 기능은 쓰지 않는다). 과목 선택은 `ChipGroup`(`components/ui`)을 쓰고 기본 과목은 점수가 있는 첫 과목(없으면 첫 과목). 그래프는 `ScoreTrendChart`를 `exams`·`subject`로 그대로 쓴다.
- [ ] **Step 3:** 상태별 화면: 불러오는 중, 오류(다른 영역은 그대로), 점수 없음(공부 설정 시험 점수로 가는 링크), 한 과목만 있음, 점수 1개(점 하나 + 기존 안내).
- [ ] **Step 4:** 기본 과목을 고르는 규칙이 있으면 `libs/dashboard.ts`의 순수 함수로 빼고(예: `defaultTrendSubject(exams)`) 테스트한다.
- [ ] **Step 5:** DESIGN.md 대시보드 그림과 설명, `DashboardPage.tsx`의 `TODO: 모의고사 점수 추이` 주석 삭제.
- [ ] **Step 6: 확인·커밋** — `npm test`, `npm run build`, `npm run lint`, `npm run format:check` → `feat: 대시보드에 모의고사 점수 추이`

### Task 8: 측정 결과 확인 (Native)

- [ ] **Step 1:** MCP `query_logs`(개발 프로젝트, 24시간 이하 구간)로 `{"call":"timing"…}` 로그를 모은다. 단계별(`analyze`·`context`·`reply`·`save` 등)과 `path`별 중앙값·90%·최대, `reply` 경로의 `analyze` 대 `reply` 비중을 구한다.
- [ ] **Step 2:** 결과를 표로 사용자에게 보이고 묻는다: 답변 생성(`reply`)이 시간의 대부분이면 "그대로 스트리밍(Task 9~10)으로 진행"을, 분석(`analyze`)이 대부분이거나 로그가 모자라면 "스트리밍을 하면서 분석 쪽도 같이 볼지"를 정한다. 사용자 답에 따라 Task 9~10의 범위를 조정한다.
- [ ] **Step 3:** 결과와 결정을 History에 적는다.

### Task 9: 서버 답변 스트리밍

**Files:**
- Create: `Backend/supabase/functions/chat/stream.ts`, `Backend/supabase/functions/chat/stream_test.ts`
- Modify: `Backend/supabase/functions/chat/llm.ts`, `Backend/supabase/functions/chat/index.ts`, `Frontend/src/interfaces/chat.ts`(스트림 이벤트 타입)

**Interfaces:**
- Produces(`stream.ts`, OpenAI·Supabase import 없음):
  - `type StreamEvent = { type: "delta"; text: string } | { type: "done"; response: ChatResponse }`
  - `encodeEvent(event: StreamEvent): string` — JSON 한 줄 + `\n`
  - `forwardDeltas(deltas: AsyncIterable<string>, send: (event: StreamEvent) => void): Promise<string>` — 조각마다 `send({type:"delta"})`, 모두 모은 전체 글을 돌려준다. **`send`가 던져도(화면이 끊겨도) 삼키고 끝까지 받는다**
- Produces(`llm.ts`): `streamReply(params: 같은 인자 generateReply): AsyncIterable<string>` — `responses.create({ …, stream: true })`로 글 조각만 흘려보낸다. 토큰 사용량 로그, "완성되지 않은 응답은 실패" 규칙(`checkResponse` 상당), timeout 30초, 재시도 없음 유지. 빈 답은 `reply_empty`로 던진다
- Consumes: `generateReply`가 쓰던 지침·문맥 조립(공통 함수로 뽑아 둘 다 쓴다)

- [ ] **Step 1: 테스트** — `stream_test.ts`: ① `encodeEvent`는 줄바꿈으로 끝나는 JSON 한 줄이고 `JSON.parse`로 돌려진다(한글·개행 포함 글도 한 줄) ② `forwardDeltas`가 조각을 순서대로 `send`하고 합친 글을 돌려준다 ③ `send`가 둘째 조각에서 던져도 나머지 조각을 끝까지 받아 전체 글을 돌려준다 ④ 조각이 하나도 없으면 빈 글을 돌려준다.
- [ ] **Step 2: 실패 확인** → `stream.ts`·`streamReply` 구현.
- [ ] **Step 3: `buildReply`를 둘로 나눈다** — 정해진 문구로 끝나는 길은 지금처럼 `Reply`를 돌려주고, 답변 GPT가 필요한 길은 "GPT 호출에 필요한 것(`generateReply` 인자)과, 완성된 글을 받아 최종 `Reply`(잘 맞은 방법 문장·마무리 질문·`action`)를 만드는 함수"를 돌려준다. 문구·분기는 바뀌지 않는다. GPT 실패·빈 답이면 지금처럼 대체 답변(`fallbackReply`)을 쓴다.
- [ ] **Step 4: `index.ts`** — 스트림 길에서 `ReadableStream`을 `Content-Type: application/x-ndjson`으로 돌려준다. 스트림이 시작되면: `streamReply` → `forwardDeltas`(조각을 `delta`로 `send`, 스트림이 닫혔어도 계속) → 최종 `Reply` 조립 → 코치 메시지 저장(`insertMessage`) → `done` 이벤트(지금 JSON 응답과 같은 `ChatResponse`) → 닫기. 순공시간 재질문 문장(`STUDY_TIME_ASK` 붙이기)도 지금처럼 최종 글에 반영한다. GPT가 중간에 실패하면 대체 답변을 저장하고 `done`으로 보낸다. Task 1의 타이머는 `first_delta`·`reply`·`store`를 스트림 안에서 잰다.
- [ ] **Step 5: 확인** — `npm test`, `npx deno check --no-lock --config supabase/functions/chat/deno.json supabase/functions/chat/index.ts`, `npx deno lint`로 이번 변경의 새 경고 없음. 코치 메시지가 정해진 문구인 경로의 응답이 JSON 한 번 그대로임을 코드로 확인한다.
- [ ] **Step 6: 커밋** — `feat: chat 답변을 스트림으로 보내기`

### Task 10: 화면 답변 스트리밍

**Files:**
- Create: `Frontend/src/libs/chatStream.ts`, `Frontend/src/libs/chatStream.test.ts`
- Modify: `Frontend/src/api/chat.ts`, `Frontend/src/hooks/useChat.ts`, `Frontend/src/pages/ChatPage.tsx`(필요하면), `Frontend/src/interfaces/chat.ts`

**Interfaces:**
- Produces(`libs/chatStream.ts`, 순수):
  - `parseStreamChunk(buffer: string, chunk: string): { events: StreamEvent[]; rest: string }` — 줄 단위로 끊어 이벤트로 바꾸고 덜 온 줄은 `rest`로 남긴다. 빈 줄과 깨진 줄은 무시한다
  - `addDelta(buffers: Map<number, string>, seq: number, text: string): Map<number, string>`와 `visibleStreamText(buffers: Map<number, string>): string` — `seq`별로 글을 쌓고, 보일 글은 **가장 최근에 글을 받은 seq의 글**(→ Ruling 8과 최종 리뷰로 '진행 중인 가장 큰 seq'로 바꿈: `visibleStreamText(buffers, live: Iterable<number>)`)
- Produces(`api/chat.ts`): `sendChatMessage(content, onDelta?: (text: string) => void): Promise<ChatResponse>` — 응답이 `application/x-ndjson`이면 스트림으로 읽어 `onDelta`를 부르고 `done`의 `response`를 돌려준다. `application/json`이면 지금 처리 그대로. 스트림이 `done` 없이 끊기면 `StreamInterruptedError`를 던진다. `sendChatChoice`는 바뀌지 않는다
- Produces(`hooks/useChat.ts`): 대기 말풍선(`PENDING_REPLY_ID`)의 글이 `visibleStreamText`로 갱신된다. `ChatState`는 그대로

- [ ] **Step 1: 테스트** — `chatStream.test.ts`: ① 한 청크에 여러 줄·줄 중간에서 잘린 청크 두 개가 이벤트를 올바르게 만든다(`rest` 이어 붙이기) ② 깨진 줄은 건너뛴다 ③ `addDelta`가 seq별로 따로 쌓는다 ④ `visibleStreamText`는 가장 최근에 글을 받은 seq의 글을 돌려주고(→ Ruling 8과 최종 리뷰로 '진행 중인 가장 큰 seq'로 바꿈), 글이 없으면 빈 글 ⑤ 한 seq가 끝나(맵에서 지워짐) 다른 seq가 남으면 남은 글을 보인다.
- [ ] **Step 2: 실패 확인** → 구현.
- [ ] **Step 3: `api/chat.ts`** — 글 보내기를 `fetch`로 바꾼다(설계 "화면의 스트림 호출"). 401은 `signOut` 후 오류, 400은 `InvalidContentError`, 그 밖 오류는 지금과 같은 오류. `emitPlanChanged`는 `done`을 받은 뒤 부른다.
- [ ] **Step 4: `useChat`** — `deliver`에 `onDelta`를 연결한다. 글 조각이 오면 대기 말풍선 글을 `visibleStreamText`로 바꾸고(처음엔 "답변을 쓰고 있어요…"), `done`이 오면 지금처럼 `settle`로 저장된 메시지로 교체하며 그 요청의 버퍼를 지운다. `StreamInterruptedError`면 **글을 입력창에 되돌리지 않고** 그날 채팅을 다시 불러와(`fetchChatMessages`) 목록을 바꾼다(→ 최종 리뷰: 답이 없으면 약 4초 뒤 한 번 더 불러오고, 기다리는 사이 바뀐 목록은 덮지 않고 합친다). 다시 불러와도 코치 답이 없으면 대기 말풍선을 지우고 "답변을 불러오지 못했어요. 잠시 후 채팅을 다시 열어 주세요." 안내(`error`)를 보인다(문구는 코치 톤에 맞게 다듬는다). 스트림 시작 전 실패는 지금처럼 말풍선을 지우고 글을 되돌린다.
- [ ] **Step 5: 확인** — `npm test`, `npm run build`, `npm run lint`, `npm run format:check`.
- [ ] **Step 6: 커밋** — `feat: 채팅 답변을 쓰는 대로 화면에 보이기`

### Task 10a: 분석 GPT 생각 수준 낮추기 (2026-12-01 추가)

**배경(Task 8 측정, 2026-12-01):** 답변 GPT 경로 6건의 전체 중앙값 10.1초 중 분석 4.5초(43%)·답변 4.6초(44%). 분석 입력은 약 1,950토큰이고 대부분 캐시돼 프롬프트를 줄여도 효과가 작다. 분석 시간은 생각(reasoning) 토큰을 따라간다(0개 → 약 2초, 약 190개 → 5~6초). 사용자는 "분석 호출만 생각 수준을 낮춰 비교하고, 결과가 나빠지면 low로 돌린다"를 골랐다.

**Files:**
- Create: `Backend/scripts/analyze-compare.ts`
- Modify: `Backend/package.json`(`"analyze:compare": "tsx scripts/analyze-compare.ts"`), `Backend/supabase/functions/chat/llm.ts`(분석 `reasoning` 값을 상수로), `LOCAL_DEV.md`(실행 방법 한 줄)

**Interfaces:**
- Consumes: `analysisInstructions`·`bundleInput`(`chat/analysisPrompt.ts`), `ANALYSIS_SCHEMA`·`parseAnalysis`·`BookRef`(`chat/analysis.ts`), `MODEL`과 같은 모델 이름(`_shared/openai.ts`는 Deno용이라 스크립트는 `openai` npm 패키지를 쓴다)
- Produces: `llm.ts`의 `ANALYZE_REASONING_EFFORT` 상수(분석 호출만), 답변 호출은 `"low"` 그대로

- [ ] **Step 1: 비교 스크립트** — `analyze-compare.ts`는 분석 호출을 `chat`과 **같은 지침·스키마·출력 상한**으로 부르고 `reasoning.effort`만 바꿔 비교한다.
  - 인자: `--efforts low,minimal,none`(기본값), `--repeat 3`(기본값). 키는 `supabase/functions/.env`의 `OPENAI_API_KEY`를 읽는다(값을 출력하지 않는다).
  - 표본: 스크립트 안에 가짜 교재 목록(과목 4개, 쪽·챕터·Day·회차 단위 섞어서)과 합성 문장 12개 이상. 학습 기록(쪽 범위, 챕터, Day, 문제 수·틀린 수), 순공시간("4시간 했어", 마무리 질문 뒤 "4시간"), 잘 맞은 방법, 공부법 질문, 사용법, 교재 추가(정보 일부), 마무리 말, 섞인 글(기록 + 질문), 연달아 보낸 두 글 묶음, 애매한 글을 덮는다. 실제 사용자 글은 쓰지 않는다.
  - 출력: effort별 분석 시간 중앙값·최대, 출력 토큰·생각 토큰 중앙값, 실패(응답 오류·`incomplete`·`parseAnalysis` 예외) 수. 표본마다 `low` 첫 결과와 **비교 필드**(intent, 과목, 교재, 분량·진도 값, 순공시간, 잘 맞은 방법 유무, 교재 추가 초안 값)가 다른 경우를 표본 이름과 함께 나열한다. 같은 effort 안의 반복끼리 달라진 것도 따로 센다(low끼리의 흔들림 기준선).
  - 결과 원문 JSON은 `--out <경로>`가 있을 때만 파일로 쓴다.
- [ ] **Step 2: `llm.ts`** — 분석 호출의 `reasoning: { effort: "low" }`를 `ANALYZE_REASONING_EFFORT` 상수로 바꾼다(값은 우선 `"low"`, 동작 변경 없음). 주석에 Task 10a 비교 결과로 정한다는 것을 적는다.
- [ ] **Step 3: 확인·커밋** — `npm test`, `npx deno check --no-lock --config supabase/functions/chat/deno.json supabase/functions/chat/index.ts`, `npx tsc --noEmit`이 스크립트에 쓸 수 있으면 함께(아니면 `npx tsx scripts/analyze-compare.ts --help`가 오류 없이 도는지). 실제 OpenAI 호출은 하지 않는다. → `chore: 분석 생각 수준 비교 스크립트`
- [ ] **Step 4 (Native): 실행과 결정** — 진행자가 `npm run analyze:compare`를 돌린다. **채택 기준**: 후보 effort가 (a) 실패 0건, (b) 비교 필드 차이가 `low`끼리의 흔들림보다 많지 않고 학습 기록·순공시간 표본에서는 차이 0건, (c) 분석 시간 중앙값이 low보다 1초 이상 짧다. 기준을 넘는 값 중 가장 빠른 것을 고르고, 없으면 `low`를 유지한다. 결과 표와 결정을 사용자에게 보이고 History에 적는다.
- [ ] **Step 5: 반영** — 채택한 값으로 `ANALYZE_REASONING_EFFORT`를 바꾸고 `npm test`·deno check → `perf: 분석 GPT 생각 수준을 <값>으로`. Task 11 배포에 함께 실리고, Task 11 Step 3에서 실제 `analyze` 시간도 비교한다.

### Task 10b: 분석 모델 비교와 DB 동시 조회 (2026-12-01 추가)

**배경:** Task 10a 결과(24표본×3): `low` 중앙 2.72초, `minimal`은 `gpt-5.6` 미지원, `none`은 -0.41초뿐이고 기록 표본 분량 차이 1건 → `low` 유지. 사용자 목표는 "늦어도 5초 안에 첫 글자". 스트리밍 뒤에도 첫 글자까지 DB 약 1.2초 + 분석 약 4.5초(실제 채팅) + 답변 첫 조각이 남는다. 사용자는 "분석만 작은 모델 비교(정확도가 `low`와 같을 때만 바꿈) + DB 동시 조회"를 골랐다.

**Files:**
- Modify: `Backend/scripts/analyze-compare.ts`, `Backend/supabase/functions/chat/llm.ts`(분석 모델 상수), `Backend/supabase/functions/chat/index.ts`(조회 동시 실행), `LOCAL_DEV.md`

**Interfaces:**
- Produces: `llm.ts`의 `ANALYZE_MODEL` 상수(값은 우선 `MODEL`, 동작 변경 없음). 답변은 `MODEL` 그대로
- 비교 스크립트: `--runs <모델:effort,…>`(기본 `gpt-5.6:low,gpt-5.4-mini:low,gpt-5.4-mini:none,gpt-5.4-nano:low,gpt-4.1-mini:-,gpt-5.6-luna:low,gpt-5.6-terra:low,gpt-5.6-sol:low`). effort `-`는 `reasoning`을 보내지 않는다(추론 모델이 아닌 경우). 첫 항목이 기준(지금 운영값 `gpt-5.6:low`)이고 최빈값 비교·핵심/보조 필드·순서 회전·`--out`은 Task 10a 그대로. 기존 `--efforts`는 `--runs`로 대체하거나 둘 다 받는다(만드는 사람이 정한다)
- 지원하지 않는 모델·값(400 `Unsupported`·`does not exist`·`not supported` 등)은 그 실행 전체를 건너뛰고 실패로 센다(Task 10a에서 문구 판별이 안 걸려 72회를 다 부른 문제)

- [ ] **Step 1: 비교 스크립트 모델 옵션** — 위 인터페이스대로. 표에 모델·effort를 함께 보인다.
- [ ] **Step 2: `llm.ts`** — 분석 호출의 `model: MODEL`을 `ANALYZE_MODEL`로(값 `MODEL`). 주석에 Task 10b 비교로 정한다고 적는다.
- [ ] **Step 3: DB 동시 조회** — `handleMessage` 경로에서 서로 기다릴 필요 없는 조회를 `Promise.all`로 묶는다(예: 처음 조회 `load`의 프로필·교재·마지막 메시지, 답변 문맥 `context`의 현황·공부법·잘 맞은 방법). **저장 순서(사용자 글 → claim → 학습 기록 → 순공시간 → 잘 맞은 방법 → 코치 메시지)와 claim 전후 관계는 바꾸지 않는다.** 응답·저장 결과·timing 단계 이름은 그대로. 이미 동시에 하고 있으면 그대로 두고 보고에 적는다.
- [ ] **Step 4: 확인·커밋** — `npm test`, chat `deno check`, 스크립트는 가짜 서버로 흐름 확인(실제 OpenAI 호출 금지). → `perf: 분석 모델 비교 옵션과 chat 조회 동시 실행`
- [ ] **Step 5 (Native): 실행과 결정** — 진행자가 비교를 돌린다. 채택 기준은 Task 10a와 같다: (a) 실패 0건, (b) 차이 비율이 기준 흔들림보다 크지 않고 핵심 표본×핵심 필드 차이 0건, (c) 분석 시간 중앙값이 기준보다 1초 이상 짧다. 넘는 것 중 가장 빠른 것. 결과 표와 결정을 사용자에게 보이고, 채택하면 `ANALYZE_MODEL`을 바꿔 `perf: 분석 모델을 <모델>로` 커밋.
- [ ] **Step 6 (Native ☁️):** 사용자 승인 뒤 배포, 실제 채팅 `timing`으로 `analyze`·`first_delta`를 스트리밍만 배포했을 때(Task 11 Step 1 측정)와 비교해 History에 적는다.

### Task 11: 배포·채팅 확인·문서 (Native ☁️)

**Files:** `SERVICE_FLOW.md`, `DESIGN.md`, `CLAUDE.md`, `LOCAL_DEV.md`, `docs/superpowers/plans/2026-10-27-roadmap.md`, `History/2026-11-24-채팅속도-대시보드.md`, `History/README.md`

- [ ] **Step 1: ☁️ 배포** — 사용자 승인 뒤 `npm test` 통과를 보고 `cd Backend; npx supabase functions deploy chat --use-api`.
- [ ] **Step 2: 사용자 브라우저 확인** (`cd Frontend; npm run dev`, 진행자는 `query_logs`와 DB로 확인):
  1. 질문을 보내면 답이 쓰이는 대로 흘러나오고, 끝나면 저장된 메시지로 바뀐다(새로고침해도 같은 글).
  2. 학습 기록("국어 3챕터 했어")·마무리 칩·교재 추가·사용법·"응/아니" 칩은 지금과 같고 정해진 문구는 JSON으로 빠르게 온다.
  3. 연달아 두 글을 보내도 답이 한 번이고 글이 섞이지 않는다.
  4. 답이 흘러나오는 중 네트워크를 끊거나(비행기 모드) 탭을 닫았다 열면 저장된 답이 보이고 글이 입력창에 되돌아오지 않는다.
  5. 대시보드: 잔디 칸을 누르면 그날 공부 시간이 아래에 보이고 같은 칸을 다시 누르면 닫힌다(폰 폭 포함), 점수 추이가 과목별로 보인다.
- [ ] **Step 3: 속도 비교** — 스트리밍 이후 `timing` 로그로 `first_delta`와 전체 시간을 모으고 Task 8의 측정과 비교해 History에 적는다(첫 글자가 몇 초 빨라졌는지).
- [ ] **Step 4: 문서** — SERVICE_FLOW(채팅 답변이 흘러나옴, 대시보드 잔디 칸 누르기·점수 추이), DESIGN(대시보드 그림·잔디·점수 추이·터치 영역 예외), CLAUDE.md(`chat` 스트리밍·`timing.ts`·`stream.ts`, Frontend 테스트), LOCAL_DEV, 로드맵(C·3단계 상태), History(Task별 기록과 리뷰 결과, 측정 결과).
- [ ] **Step 5: 계획 범위 최종 리뷰** — task-reviewer와 code-reviewer에게 같은 diff(`develop..feature/dashboard_chat_speed`)를 동시에 맡긴다. 지적은 한 번에 고치고 범위 재리뷰한다.
- [ ] **Step 6: 커밋** — `docs: 채팅 속도·대시보드 문서 반영`
