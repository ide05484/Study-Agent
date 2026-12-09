# 채팅으로 교재별 목표 완독일 정하기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 채팅에서 "보건행정 기본서 60회, 1회독 12월 31일까지 끝낼게"라고 말하면 그 교재 그 회독의 목표일을 저장하고 내일부터의 분량을 다시 나눈다.

**Architecture:** 분석에 `book_target` 의도를 더하고, 초안·되묻기·날짜 검사·문구를 순수 모듈 `chat/bookTarget.ts`에 모은다. 확인 칩(응/아니)은 기존 `ConfirmAction` 틀에 `book_target` 종류를 더해 쓴다. 저장 뒤 재분배는 `_shared/replan.ts`에 옵션(`fromTomorrowBookIds`)을 더해 그 교재만 내일부터 나누고, 오늘의 미진행 줄은 새 계획에 그대로 다시 넣어 오늘 분량을 지킨다. DB 스키마·DB 함수·`_shared/plan.ts`는 바꾸지 않는다.

**Tech Stack:** Supabase Edge Functions(Deno, TypeScript), `deno test`; Frontend React 19 + Vitest(`libs/` 순수 함수).

**Spec:** [docs/superpowers/specs/2026-12-09-chat-book-target-date-design.md](../specs/2026-12-09-chat-book-target-date-design.md)

## Global Constraints

- 스키마 변경 없음. 목표일은 `books.round_targets date[]`(n번째 = n회독 목표일, null은 없음, check `cardinality(round_targets) <= target_rounds`)에 저장한다.
- DB 마이그레이션을 새로 만들지 않는다. `private.replace_daily_tasks_impl`과 `_shared/plan.ts`는 고치지 않는다.
- `chat`의 GPT 호출 상한은 메시지당 분석 1 + 답변 1이다. `book_target` 경로는 **정해진 문구**로만 답한다(답변 GPT를 부르지 않는다 = `buildReply`의 `fixed(...)`를 쓴다).
- OpenAI·Supabase를 import하는 파일은 테스트에서 불러오지 않는다. 로직은 순수 모듈에 두고 `deno test`로 덮는다.
- "오늘"은 서버 `studyDayKey`로만 구한다(공부 하루 경계 새벽 2시). 목표일은 `YYYY-MM-DD` 문자열이다.
- 목표일로 받는 범위: **내일 이상**, **시험 전날 이하**, **앞 회독의 정해진 목표일보다 늦게**, **뒤 회독의 정해진 목표일보다 이르게**.
- 빡빡함 기준: 하루 분량 > `total_units / 7`(`TIGHT_UNITS_DIVISOR = 7`).
- 목표 회독 수(`target_rounds`)를 올릴 때는 확인 문구에 그 줄을 넣어 함께 확인받는다.
- 코치 문구 말투는 [docs/coach/coach-tone.md](../../coach/coach-tone.md)를 따른다(반말 금지, "~해요"체, 짧게).
- 커밋 메시지에 Claude 표시 줄(`Co-Authored-By` 등)을 넣지 않는다.
- 확인 명령: Backend는 `cd Backend && npm test`, 한 파일은 `npx deno test --no-lock supabase/functions/chat/<파일>`. Frontend는 `cd Frontend && npm test`, 타입은 `npm run build`.

## Review Focus

1. **목표일을 바꾼 교재의 오늘 분량이 사라지거나 두 번 나뉘는 것** — 오늘 미진행 줄은 그대로 남고, 내일 줄은 그 줄의 끝 다음 단위에서 시작해야 한다(Task 4 테스트).
2. **같은 이름 교재를 잘못 고르는 것** — 제목만으로 후보가 둘 이상이면 저장하지 않고 총 분량을 묻는다(Task 1 테스트).
3. **목표일 메시지의 숫자가 진도로 저장되는 것** — "60회"가 `entries`로 들어가면 `current_unit`이 틀어진다(Task 2 테스트).
4. **목표 회독 수보다 큰 회독의 목표일을 받고도 분량이 안 나뉘는 것** — `target_rounds`를 함께 올려야 `plan.ts`가 그 회독을 나눈다(Task 1·5 테스트).
5. **끝난 칩을 다시 눌러 목표일이 두 번 저장되는 것** — `book_target` 칩도 기존 `fresh` 검사를 타야 저장되고(Task 5 Step 5), 끝난 칩은 목표일 문구로 답한다(Task 3 `expiredConfirmText` 테스트).

---

### Task 1: 목표일 순수 로직 모듈

**Files:**
- Create: `Backend/supabase/functions/chat/bookTarget.ts`
- Test: `Backend/supabase/functions/chat/bookTarget_test.ts`

**Interfaces:**
- Consumes: `_shared/plan.ts`의 `completedUnits`, `_shared/units.ts`의 `withUnit`, `_shared/date.ts`의 `addDays`·`diffDays`·`monthDayLabel`(Task 1에서 `export`로 바꾼다), `_shared/subjects.ts`의 `SUBJECT_LABELS`, `chat/analysis.ts`의 `BookRef`. Task 2가 `BookRef`에 칸을 더하기 전이라, 이 Task가 쓸 타입을 `bookTarget.ts`에 직접 선언한다: `export type TargetBook = BookRef & { round_targets: (string | null)[]; daily_amount: number | null }`(Task 2 뒤에는 `BookRef`가 이미 그 칸을 가져 그대로 맞는다).
- Produces:
  - `interface BookTargetDraft { book_id: string | null; title: string | null; total_units: number | null; round: number | null; date: string | null }`
  - `type BookTargetPatch = { [K in keyof BookTargetDraft]: BookTargetDraft[K] | null }`
  - `const EMPTY_TARGET_DRAFT: BookTargetDraft`
  - `type BookTargetStep = "ask" | "confirm" | "edit"`
  - `interface BookTargetAction { kind: "book_target"; step: BookTargetStep; draft: BookTargetDraft }`
  - `function toTargetDate(v: unknown): string | null` — `YYYY-MM-DD` 모양만, 아니면 null
  - `function parseBookTargetAction(v: unknown): BookTargetAction | null`
  - `function mergeTarget(base: BookTargetDraft, patch: BookTargetPatch | null): BookTargetDraft`
  - `type BookMatch = { kind: "found"; book: TargetBook } | { kind: "ambiguous"; candidates: TargetBook[] } | { kind: "unknown" } | { kind: "no_title" }`
  - `function matchBook(draft: BookTargetDraft, books: TargetBook[]): BookMatch`
  - `type RoundPick = { kind: "ok"; round: number; raiseRounds: number | null } | { kind: "confirm_next"; round: number } | { kind: "past"; said: number; suggest: number }`
  - `function pickRound(book: TargetBook, draft: BookTargetDraft): RoundPick`
  - `type DateProblem = { kind: "past" } | { kind: "after_exam"; examDate: string } | { kind: "before_round"; round: number; date: string } | { kind: "after_round"; round: number; date: string }`
  - `function checkTargetDate(book: TargetBook, round: number, date: string, today: string, examDate: string | null): DateProblem | null`
  - `function remainingUnits(book: TargetBook, round: number): number`
  - `function dailyAmount(book: TargetBook, round: number, date: string, today: string): number`
  - `function isTight(book: TargetBook, amount: number): boolean`
  - `const TIGHT_UNITS_DIVISOR = 7`
  - `function targetAskText(draft: BookTargetDraft, reason: AskReason): string` — `type AskReason = { kind: "title" } | { kind: "amount"; candidates: TargetBook[] } | { kind: "date" } | { kind: "round_next"; book: TargetBook; round: number } | { kind: "round_past"; said: number; suggest: number } | { kind: "date_problem"; problem: DateProblem }`
  - `function targetConfirmText(book: TargetBook, round: number, date: string, amount: number, tight: boolean, raiseRounds: number | null): string`
  - `function targetSavedText(book: TargetBook, round: number, date: string, tomorrow: { start_unit: number; end_unit: number } | null, skipped: "no_exam" | "exam_passed" | "failed" | null): string`
  - `const TARGET_EDIT_TEXT: string`
  - `const TARGET_EXPIRED_TEXT: string`

- [ ] **Step 1: `monthDayLabel`을 `_shared/date.ts`에서 `export`로 바꾼다**

지금 모듈 안에서만 쓰는 함수다. `dayLabel`은 그대로 둔다.

- [ ] **Step 2: 실패하는 테스트를 쓴다** (`bookTarget_test.ts`)

`TargetBook` 틀 하나(`{ id: "b1", subject: "health_admin", title: "보건행정 기본서", unit: "session", total_units: 60, current_round: 1, current_unit: 10, target_rounds: 1, daily_amount: null, round_targets: [] }`)를 바꿔 쓰는 헬퍼로 아래를 덮는다.

```ts
Deno.test("toTargetDate: YYYY-MM-DD만 받는다", () => {
  assertEquals(toTargetDate("2026-12-31"), "2026-12-31");
  assertEquals(toTargetDate("12/31"), null);
  assertEquals(toTargetDate(20261231), null);
});

Deno.test("mergeTarget: 말한 항목만 덮고 다른 교재를 말하면 초안을 비운다", () => {
  // title이 바뀌고 total_units도 함께 오면 다른 교재다 → round·date만 남기고 book_id·title·total_units는 새 값
});

Deno.test("matchBook: book_id가 목록에 있으면 그 교재", ...);
Deno.test("matchBook: 제목이 같은 교재가 둘이면 ambiguous", ...);          // Review Focus 2
Deno.test("matchBook: 제목이 같은 교재가 둘인데 총 분량으로 하나면 found", ...);
Deno.test("matchBook: 제목이 목록에 없으면 unknown", ...);
Deno.test("matchBook: 제목도 book_id도 없으면 no_title", ...);

Deno.test("pickRound: 말한 회독이 있으면 그 회독", ...);
Deno.test("pickRound: 회독을 말하지 않고 지금 회독이 안 끝났으면 지금 회독", ...);
Deno.test("pickRound: 회독을 말하지 않고 지금 회독을 끝냈으면 confirm_next", ...);
Deno.test("pickRound: 이미 끝난 회독을 말하면 past", ...);
Deno.test("pickRound: 목표 회독 수보다 큰 회독이면 raiseRounds가 그 값", ...);  // Review Focus 4

Deno.test("checkTargetDate: 오늘·어제는 past", ...);                       // 내일부터만 받는다
Deno.test("checkTargetDate: 시험일 당일 이후는 after_exam", ...);
Deno.test("checkTargetDate: 앞 회독 목표일보다 이르면 before_round", ...);
Deno.test("checkTargetDate: 뒤 회독 목표일보다 늦으면 after_round", ...);
Deno.test("checkTargetDate: 시험일이 없으면 상한을 보지 않는다", ...);

Deno.test("remainingUnits: 그 회독 끝까지 남은 분량", () => {
  // total 60, current_round 1, current_unit 10, round 1 → 50
  // round 2(1회독 끝남: current_round 2, current_unit 0) → 60
});
Deno.test("dailyAmount: 남은 분량을 내일부터 목표일까지 날 수로 올려 나눈다", () => {
  // today 2026-12-09, date 2026-12-19(10일), 남은 50 → 5
  // today 2026-12-09, date 2026-12-18(9일), 남은 50 → 6
});
Deno.test("isTight: 총 분량의 1/7을 넘으면 true", () => {
  // total 60 → 9 이하 false, 9 초과 true (60/7 ≈ 8.57)
});

Deno.test("targetConfirmText: 하루 분량이 들어간다", ...);
Deno.test("targetConfirmText: 빡빡하면 재확인 줄이 붙는다", ...);
Deno.test("targetConfirmText: 목표 회독을 올릴 때 그 줄이 붙는다", ...);
Deno.test("targetSavedText: 내일 분량이 있으면 알린다 / 없으면 그 줄을 뺀다", ...);
Deno.test("parseBookTargetAction: 모르는 모양·틀린 날짜는 null로 돌린다", ...);
```

- [ ] **Step 3: 테스트가 실패하는지 확인한다**

Run: `cd Backend && npx deno test --no-lock supabase/functions/chat/bookTarget_test.ts`
Expected: FAIL (`bookTarget.ts`가 없음)

- [ ] **Step 4: `bookTarget.ts`를 구현한다**

Produces의 시그니처 그대로. 정하는 규칙만 적는다.

- `matchBook`: `book_id`가 목록에 있으면 `found`. 없으면 `title`을 공백 정리(`replace(/\s+/g, " ").trim()`)해 같은 제목을 모으고, 후보가 1이면 `found`, 2 이상이면 `draft.total_units`와 같은 후보가 하나일 때 `found`·아니면 `ambiguous`, 0이면 `unknown`. `book_id`·`title`이 모두 없으면 `no_title`.
- `pickRound`: 말한 회독이 `current_round`보다 작으면 `past`(`suggest`는 아래 규칙으로 고른 회독). 말하지 않았으면 `current_unit < total_units`면 `current_round`, 아니면 `confirm_next`로 `current_round + 1`. 정해진 회독이 `target_rounds`보다 크면 `raiseRounds`에 그 회독을 담는다(아니면 null).
- `checkTargetDate`: `date <= today` → `past`. `examDate !== null && date >= examDate` → `after_exam`. `round_targets`의 `round - 1`보다 앞 칸 중 마지막으로 채운 값보다 이르면 `before_round`, 뒤 칸 중 처음 채운 값보다 늦으면 `after_round`.
- `dailyAmount`: `Math.ceil(remainingUnits / diffDays(today, date))`. 남은 분량이 0 이하면 0.
- `isTight`: `amount > book.total_units / TIGHT_UNITS_DIVISOR`.
- 문구는 `withUnit`·`monthDayLabel`·`SUBJECT_LABELS`로 만든다. 확인 문구에는 교재 제목, 회독, 목표일, "내일부터 하루 ~씩"이 들어간다.

- [ ] **Step 5: 테스트가 통과하는지 확인한다**

Run: `cd Backend && npx deno test --no-lock supabase/functions/chat/bookTarget_test.ts`
Expected: PASS

- [ ] **Step 6: 커밋**

```bash
git add Backend/supabase/functions/chat/bookTarget.ts Backend/supabase/functions/chat/bookTarget_test.ts Backend/supabase/functions/_shared/date.ts
git commit -m "feat: 채팅 목표 완독일 순수 로직"
```

---

### Task 2: 분석에 `book_target` 의도 더하기

**Files:**
- Modify: `Backend/supabase/functions/chat/analysis.ts`
- Modify: `Backend/supabase/functions/chat/analysisPrompt.ts`
- Test: `Backend/supabase/functions/chat/analysis_test.ts`, `Backend/supabase/functions/chat/analysisPrompt_test.ts`

**Interfaces:**
- Consumes: Task 1의 `BookTargetPatch`·`toTargetDate`·`BookTargetDraft`.
- Produces:
  - `INTENTS`에 `"book_target"` 추가 → `Intent`에 포함
  - `BookRef`에 `round_targets: (string | null)[]`, `daily_amount: number | null` 추가
  - `Analysis`에 `target: BookTargetPatch | null` 추가
  - `ANALYSIS_SCHEMA`에 `target` 항목(필수, nullable)
  - `analysisInstructions(books, today, pending, asked, bundled)`의 `pending` 인자 타입을 `{ book: BookDraft } | { target: BookTargetDraft } | null`로 넓힌다

- [ ] **Step 1: 실패하는 테스트를 쓴다**

`analysis_test.ts`:

```ts
Deno.test("parseAnalysis: book_target 의도와 target을 읽는다", ...);
Deno.test("parseAnalysis: target의 틀린 날짜·범위 밖 숫자는 null", ...);
Deno.test("parseAnalysis: target 항목이 모두 null이면 target은 null", ...);
Deno.test("parseAnalysis: book_target 메시지는 교재를 짐작해 entries를 만들지 않는다", () => {
  // intent "book_target", 같은 과목 교재가 하나뿐, entries에 book_id 없는 줄 하나
  // → entries 빈 배열 (inferBook = false)
});                                                                      // Review Focus 3
Deno.test("parseAnalysis: 모르는 intent는 question", ...);  // 이미 있으면 그대로 둔다
```

`analysisPrompt_test.ts`:

```ts
Deno.test("analysisInstructions: 받아 둔 목표일 초안을 알린다", ...);
Deno.test("analysisInstructions: 교재 목록에 총 분량이 보인다", ...);  // 같은 이름 구분용(이미 progressLabel에 있음을 고정)
```

- [ ] **Step 2: 테스트가 실패하는지 확인한다**

Run: `cd Backend && npx deno test --no-lock supabase/functions/chat/analysis_test.ts supabase/functions/chat/analysisPrompt_test.ts`
Expected: FAIL

- [ ] **Step 3: `analysis.ts`를 고친다**

`parseTarget(v: unknown): BookTargetPatch | null`을 더한다(`parseBook`과 같은 꼴: 틀린 항목은 null, 모두 null이면 null). `inferBook`은 `intent !== "book_add" && intent !== "book_target"`로 바꾼다. `BookRef`에 두 칸을 더한다.

- [ ] **Step 4: `analysisPrompt.ts`를 고친다**

지침에 더할 것:
- intent 목록에 `book_target: 교재 하나를 언제까지 끝내겠다고 말하거나 그 목표일을 미루려 한다`
- `schedule`과의 경계: 교재를 지목하고 목표일을 정하거나 미루려는 말이면 `book_target`, 교재 없이 일정 전반을 말하면 `schedule`
- `target` 항목 설명: `book_id`(목록에서 고르고 모르면 null), `title`, `total_units`(같은 이름 구분용), `round`(말했을 때만), `date`(`오늘 날짜`를 기준으로 `YYYY-MM-DD`로 바꿔 넣고 말하지 않았으면 null)
- `목표일 메시지에서 말한 총 분량·회독은 entries에 넣지 않는다` 한 줄
- 받아 둔 목표일 초안 블록(`targetPendingBlock`): 교재·회독·날짜와 빠진 항목, "이 메시지가 그걸 채우거나 고치는 말이면 intent는 book_target"

- [ ] **Step 5: 테스트가 통과하는지 확인한다**

Run: `cd Backend && npm test`
Expected: PASS (`BookRef`에 칸이 늘어 깨지는 기존 테스트가 있으면 그 테스트의 교재 틀에 두 칸을 채운다)

- [ ] **Step 6: 커밋**

```bash
git add Backend/supabase/functions/chat/analysis.ts Backend/supabase/functions/chat/analysisPrompt.ts Backend/supabase/functions/chat/analysis_test.ts Backend/supabase/functions/chat/analysisPrompt_test.ts
git commit -m "feat: 분석에 목표 완독일 의도 추가"
```

---

### Task 3: 확인 칩에 `book_target` 종류 더하기 (서버·화면)

**Files:**
- Modify: `Backend/supabase/functions/chat/actions.ts`, `Backend/supabase/functions/chat/wrapUp.ts`
- Modify: `Frontend/src/interfaces/chat.ts`, `Frontend/src/libs/chatAction.ts`
- Test: `Backend/supabase/functions/chat/actions_test.ts`, `Backend/supabase/functions/chat/wrapUp_test.ts`, `Frontend/src/libs/chatAction.test.ts`(없으면 만든다)

**Interfaces:**
- Consumes: Task 1의 `BookTargetAction`·`parseBookTargetAction`·`TARGET_EXPIRED_TEXT`.
- Produces: `ChatAction`에 `BookTargetAction` 포함, `ConfirmAction`에 `(BookTargetAction & { step: "confirm" })` 포함. 화면 `ChatAction`·`isConfirmChipShown`도 같은 모양.

- [ ] **Step 1: 실패하는 테스트를 쓴다**

```ts
// actions_test.ts
Deno.test("parseAction: book_target action을 읽는다", ...);
Deno.test("parseAction: 틀린 book_target은 null", ...);
Deno.test("isConfirmAction: book_target confirm만 true", ...);
Deno.test("studyTimeAskAction: 받아 둔 목표일 초안도 confirm이면 edit으로 돌린다", ...);
// wrapUp_test.ts
Deno.test("expiredConfirmText: book_target은 목표일 문구", ...);
// Frontend chatAction.test.ts
it('book_target confirm이면 칩을 보인다', ...)
it('book_target ask·edit이면 칩을 숨긴다', ...)
```

- [ ] **Step 2: 테스트가 실패하는지 확인한다**

Run: `cd Backend && npx deno test --no-lock supabase/functions/chat/actions_test.ts supabase/functions/chat/wrapUp_test.ts`
Run: `cd Frontend && npm test -- chatAction`
Expected: FAIL

- [ ] **Step 3: 서버·화면 타입을 넓힌다**

`actions.ts`: `ChatAction`·`ConfirmAction`에 `BookTargetAction`을 더하고 `parseAction`의 `switch`에 `case "book_target"`, `isConfirmAction`에 조건, `studyTimeAskAction`의 인자 타입을 `BookAddAction | BookTargetAction | null`로 넓힌다(둘 다 `confirm` → `edit`). `wrapUp.ts`의 `expiredConfirmText`에 `book_target` 분기.

`Frontend/src/interfaces/chat.ts`: `BookTargetDraft`·`BookTargetAction`을 서버와 같은 모양으로 더하고 `ChatAction`에 넣는다. `libs/chatAction.ts`: `action.kind === 'book_target'`도 칩을 보인다.

- [ ] **Step 4: 테스트와 타입 체크가 통과하는지 확인한다**

Run: `cd Backend && npm test`
Run: `cd Frontend && npm test && npm run build`
Expected: PASS

- [ ] **Step 5: 커밋**

```bash
git add Backend/supabase/functions/chat/actions.ts Backend/supabase/functions/chat/actions_test.ts Backend/supabase/functions/chat/wrapUp.ts Backend/supabase/functions/chat/wrapUp_test.ts Frontend/src/interfaces/chat.ts Frontend/src/libs/chatAction.ts Frontend/src/libs/chatAction.test.ts
git commit -m "feat: 목표 완독일 확인 칩 종류 추가"
```

---

### Task 4: 그 교재만 내일부터 다시 나누기

**Files:**
- Modify: `Backend/supabase/functions/_shared/replan.ts`
- Modify: `Backend/supabase/functions/chat/index.ts:731`, `Backend/supabase/functions/dawn-replan/index.ts:53`, `Backend/supabase/functions/plan-generator/index.ts:18`
- Test: `Backend/supabase/functions/_shared/replan_test.ts`

**Interfaces:**
- Produces: `replan(sb: SupabaseClient, userId: string, options?: ReplanOptions): Promise<ReplanResult>`, `interface ReplanOptions { writer?: ReplanWriter; fromTomorrowBookIds?: readonly string[] }`. 부르는 쪽: `replan(sb, userId)`, `replan(admin, id, { writer: "service" })`, `replan(sb, userId, { fromTomorrowBookIds: [bookId] })`.

- [ ] **Step 1: 실패하는 테스트를 쓴다**

`replan_test.ts`의 가짜 클라이언트를 늘려 오늘 줄 조회를 흉내 낸다.

```ts
Deno.test("replan: fromTomorrowBookIds 교재의 오늘 미진행 줄은 그대로 다시 넣는다", () => {
  // 오늘 줄 pending 1–5가 있는 교재에 fromTomorrowBookIds를 주면
  // 넘긴 tasks에 그 오늘 줄(task_date = today, 1–5)이 그대로 들어 있다
});                                                                      // Review Focus 1
Deno.test("replan: 내일 줄은 오늘 줄의 끝 다음 단위에서 시작한다", () => {
  // 오늘 1–5(진도 0)이면 내일 줄의 start_unit은 6이고 1–5가 두 번 나오지 않는다
});                                                                      // Review Focus 1
Deno.test("replan: 오늘 줄이 done·partial이면 지금처럼 내일부터만 나눈다", ...);
Deno.test("replan: fromTomorrowBookIds에 없는 교재는 오늘부터 그대로 나눈다", ...);
Deno.test("replan: writer service는 replace_daily_tasks_for_user를 부른다", ...);  // 기존 테스트를 새 시그니처로 옮긴다
```

- [ ] **Step 2: 테스트가 실패하는지 확인한다**

Run: `cd Backend && npx deno test --no-lock supabase/functions/_shared/replan_test.ts`
Expected: FAIL

- [ ] **Step 3: `replan.ts`를 고친다**

- 세 번째 인자를 `ReplanOptions`로 바꾼다(기본값 `{}`, `writer`의 기본은 `"own"`).
- 오늘 줄 조회를 `status`와 분량까지 읽게 바꾼다: `.select("book_id, start_unit, end_unit, status").eq("task_date", today)`. 조회 한 번으로 `doneBookIds`(status가 done·partial)와 오늘 미진행 줄을 모두 얻는다.
- `fromTomorrowBookIds`에 든 교재는 `planBookFromTomorrow`로 나누고, 그 교재의 오늘 미진행 줄이 있으면 ① 그 줄을 `tasks`에 그대로 더하고 ② `current_round`·`current_unit`만 그 줄의 끝 위치로 바꾼 교재를 `planBookFromTomorrow`에 넘긴다(끝 위치 = `(round - 1) * total_units + end_unit`를 `current_round`·`current_unit`로 되돌린 값).
- 머리말 주석에 이 규칙을 적는다(오늘 분량을 지키는 이유).

- [ ] **Step 4: 부르는 곳 3군데를 새 시그니처로 고친다**

`chat/index.ts:731` → `replan(sb, userId)`(그대로), `dawn-replan/index.ts:53` → `replan(admin, id, { writer: "service" })`, `plan-generator/index.ts:18`은 인자 수만 맞춘다.

- [ ] **Step 5: 테스트가 통과하는지 확인한다**

Run: `cd Backend && npm test`
Expected: PASS

- [ ] **Step 6: 커밋**

```bash
git add Backend/supabase/functions/_shared/replan.ts Backend/supabase/functions/_shared/replan_test.ts Backend/supabase/functions/chat/index.ts Backend/supabase/functions/dawn-replan/index.ts Backend/supabase/functions/plan-generator/index.ts
git commit -m "feat: 교재 하나만 내일부터 다시 나누는 옵션"
```

---

### Task 5: 채팅 흐름 연결 (되묻기 → 확인 칩 → 저장)

**Files:**
- Modify: `Backend/supabase/functions/chat/index.ts`(`buildReply`의 의도 분기, `answerConfirm`의 저장 분기, `held`·`asked` 읽기)
- Modify: `Backend/supabase/functions/chat/db.ts`(`BOOK_COLUMNS`, `saveRoundTarget`)
- Test: `Backend/supabase/functions/chat/bookTarget_test.ts`(흐름을 정하는 순수 함수를 더해 덮는다)

**Interfaces:**
- Consumes: Task 1의 모듈 전부, Task 2의 `Analysis.target`, Task 4의 `replan(..., { fromTomorrowBookIds })`.
- Produces:
  - `chat/db.ts`: `saveRoundTarget(sb, bookId, roundTargets: (string | null)[], targetRounds: number | null): Promise<void>` — `targetRounds`가 null이면 `round_targets`만 바꾼다. `BOOK_COLUMNS`에 `round_targets, daily_amount` 추가.
  - `chat/bookTarget.ts`: `planTargetReply(books, draft, today, examDate): TargetReply` — `type TargetReply = { kind: "ask"; text: string; draft: BookTargetDraft } | { kind: "confirm"; text: string; draft: BookTargetDraft; book: TargetBook; round: number; date: string; raiseRounds: number | null } | { kind: "to_book_add"; text: string; target: { round: number | null; date: string } }`
  - `chat/bookTarget.ts`: `nextRoundTargets(book: TargetBook, round: number, date: string): (string | null)[]` — `round_targets`를 `round` 길이까지 null로 늘리고 `round - 1` 칸에 날짜를 넣은 새 배열

- [ ] **Step 1: 실패하는 테스트를 쓴다** (`bookTarget_test.ts`에 이어서)

```ts
Deno.test("planTargetReply: 교재·회독·날짜가 다 있으면 confirm", ...);
Deno.test("planTargetReply: 날짜가 없으면 날짜를 묻는다", ...);
Deno.test("planTargetReply: 같은 이름 교재가 둘이면 총 분량을 묻는다", ...);
Deno.test("planTargetReply: 목록에 없는 교재면 to_book_add", ...);
Deno.test("planTargetReply: 날짜가 범위 밖이면 이유를 말하고 다시 묻는다", ...);
Deno.test("planTargetReply: 회독을 말하지 않고 지금 회독을 끝냈으면 다음 회독인지 확인한다", ...);
Deno.test("nextRoundTargets: 빈 배열에 3회독 목표일을 넣으면 [null, null, date]", ...);
Deno.test("nextRoundTargets: 기존 값은 그대로 두고 그 칸만 바꾼다", ...);
```

- [ ] **Step 2: 테스트가 실패하는지 확인한다**

Run: `cd Backend && npx deno test --no-lock supabase/functions/chat/bookTarget_test.ts`
Expected: FAIL

- [ ] **Step 3: `planTargetReply`·`nextRoundTargets`를 구현한다**

`planTargetReply`는 설계의 흐름 3~6을 순서대로 돈다: `matchBook` → (`unknown`이면 `to_book_add`, `ambiguous`·`no_title`이면 `ask`) → `pickRound` → (`confirm_next`·`past`면 `ask`) → 날짜 없으면 `ask` → `checkTargetDate` → 문제 있으면 `ask` → `dailyAmount`·`isTight`로 `confirm`.

- [ ] **Step 4: `db.ts`에 `saveRoundTarget`을 더하고 `BOOK_COLUMNS`를 늘린다**

`books` update는 사용자 클라이언트(RLS)로 한다. `targetRounds`가 있으면 `target_rounds`를 함께 올린다(check 제약 때문에 `round_targets`와 같은 update에서 올려야 한다).

- [ ] **Step 5: `index.ts`를 잇는다**

- `held`를 읽는 자리(`index.ts:281`)에서 `coachAction.kind === "book_target"`도 받아 `heldTarget`으로 둔다. `analyzeBundle`·`analysisInstructions`에 넘기는 `pending`을 `{ book }` 또는 `{ target }`으로 고른다.
- `buildReply`에 `intent === "book_target"` 분기를 더한다: `mergeTarget(heldTarget?.draft ?? EMPTY_TARGET_DRAFT, p.analysis.target)` → `planTargetReply` → `fixed(text, { kind: "book_target", step, draft })`. `to_book_add`면 `fixed(text, { kind: "book_add", step: "ask", draft: EMPTY_DRAFT, target })`(Task 6의 `target` 항목).
- `isWrapUpNeeded`의 제외 목록에 `book_target`을 더한다(교재 추가와 같은 이유).
- `answerConfirm`에 `pending?.kind === "book_target"` 분기를 더한다: "아니"면 `TARGET_EDIT_TEXT` + `step: "edit"`, "응"이면 교재를 다시 읽어 확인 → `saveRoundTarget` → `replan(sb, userId, { fromTomorrowBookIds: [book.id] })` → `targetSavedText`(내일 줄은 `result.tasks`에서 `book_id`와 `addDays(today, 1)`로 찾는다) → `planChanged`/`replanFailed`는 교재 추가 경로와 같게 둔다. 저장은 하고 재분배가 실패하면 `skipped: "failed"`로 알린다.
- 끝난 칩(`fresh`가 false)은 기존 `expiredText` 경로를 그대로 타 `TARGET_EXPIRED_TEXT`가 나온다. 저장은 `fresh`일 때만 한다.

- [ ] **Step 6: 테스트와 타입 체크가 통과하는지 확인한다**

Run: `cd Backend && npm test`
Expected: PASS. `deno check`가 `index.ts`를 보지 않으므로 타입은 `npx deno check supabase/functions/chat/index.ts`로 한 번 본다.

- [ ] **Step 7: 커밋**

```bash
git add Backend/supabase/functions/chat/index.ts Backend/supabase/functions/chat/db.ts Backend/supabase/functions/chat/bookTarget.ts Backend/supabase/functions/chat/bookTarget_test.ts
git commit -m "feat: 채팅에서 목표 완독일 저장과 재분배"
```

---

### Task 6: 없는 교재는 추가하면서 목표일까지 받기

**Files:**
- Modify: `Backend/supabase/functions/chat/bookDraft.ts`(`BookAddAction.target`, `confirmText`·`savedText`)
- Modify: `Backend/supabase/functions/chat/db.ts`(`insertBook`), `Backend/supabase/functions/chat/index.ts`(교재 저장 분기)
- Modify: `Frontend/src/interfaces/chat.ts`(`BookAddAction.target`)
- Test: `Backend/supabase/functions/chat/bookDraft_test.ts`

**Interfaces:**
- Produces:
  - `interface BookAddAction { kind: "book_add"; step: BookAddStep; draft: BookDraft; target?: BookAddTarget | null }`, `interface BookAddTarget { round: number | null; date: string }`
  - `parseBookAddAction`이 `target`을 검증한다(날짜가 틀리면 `target`은 null)
  - `confirmText(d: CompleteDraft, duplicate: boolean, target: BookAddTarget | null): string`
  - `savedText(d: CompleteDraft, outcome: SaveOutcome, target: BookAddTarget | null): string`
  - `insertBook(sb, userId, d: CompleteDraft, roundTargets: (string | null)[]): Promise<{ id: string }>`

- [ ] **Step 1: 실패하는 테스트를 쓴다**

```ts
Deno.test("parseBookAddAction: target의 틀린 날짜는 null", ...);
Deno.test("parseBookAddAction: target이 없어도 읽힌다", ...);  // 기존 저장분과 호환
Deno.test("confirmText: target이 있으면 목표일 줄이 붙는다", ...);
Deno.test("savedText: target이 있으면 목표일도 알린다", ...);
Deno.test("targetRoundsFor: target.round가 target_rounds보다 크면 올린 값", ...);
```

마지막 테스트가 가리키는 `function targetRoundsFor(draft: CompleteDraft, target: BookAddTarget | null): number`를 `bookDraft.ts`에 더한다(새 교재의 `target_rounds`를 정한다).

- [ ] **Step 2: 테스트가 실패하는지 확인한다**

Run: `cd Backend && npx deno test --no-lock supabase/functions/chat/bookDraft_test.ts`
Expected: FAIL

- [ ] **Step 3: `bookDraft.ts`를 고친다**

`target`은 선택 항목이라 기존 흐름(목표일 없이 교재만 추가)은 그대로 돈다. 회독을 말하지 않은 `target`(`round: null`)은 1회독 목표일로 본다.

- [ ] **Step 4: 저장 자리를 고친다**

`index.ts`의 교재 저장 분기에서 `nextRoundTargets`와 같은 규칙으로 `round_targets`를 만들어 `insertBook`에 넘기고, `target_rounds`는 `targetRoundsFor`로 정한다. 새 교재의 분량은 지금처럼 **오늘부터** 나눈다(`replan(sb, userId)` 그대로). `confirmText`·`savedText` 호출에 `pending.target ?? null`을 넘긴다.

- [ ] **Step 5: 테스트와 타입 체크가 통과하는지 확인한다**

Run: `cd Backend && npm test && npx deno check supabase/functions/chat/index.ts`
Run: `cd Frontend && npm run build`
Expected: PASS

- [ ] **Step 6: 커밋**

```bash
git add Backend/supabase/functions/chat/bookDraft.ts Backend/supabase/functions/chat/bookDraft_test.ts Backend/supabase/functions/chat/db.ts Backend/supabase/functions/chat/index.ts Frontend/src/interfaces/chat.ts
git commit -m "feat: 없는 교재는 추가하면서 목표일까지 저장"
```

---

### Task 7: 하루 첫 메시지의 '최소 분량' 안내

**Files:**
- Modify: `Frontend/src/libs/welcome.ts`, `Frontend/src/hooks/useChat.ts`
- Test: `Frontend/src/libs/welcome.test.ts`

**Interfaces:**
- Produces: `welcomeText(today: string, examDate: string | null, hasTasks: boolean): { content: string; action: ChatAction | null }`, `export const MIN_AMOUNT_NOTE: string`

- [ ] **Step 1: 실패하는 테스트를 쓴다**

```ts
it('오늘 분량이 있으면 최소 분량 안내가 들어간다', ...)
it('오늘 분량이 없으면 안내를 넣지 않는다', ...)
it('시험일이 없거나 지난 날에는 안내를 넣지 않는다', ...)
it('공부 가능 시간 질문은 마지막 줄로 남는다', ...)
```

- [ ] **Step 2: 테스트가 실패하는지 확인한다**

Run: `cd Frontend && npm test -- welcome`
Expected: FAIL

- [ ] **Step 3: `welcome.ts`를 고친다**

`MIN_AMOUNT_NOTE`는 "주어진 분량은 끝까지 마치기 위한 **최소 분량**이고 더 해도 된다"는 뜻의 한 문장이다. 시험일이 있고 남은 날이 1 이상이며 `hasTasks`가 true일 때만, 응원 문구 뒤·공부 가능 시간 질문 앞에 넣는다.

- [ ] **Step 4: `useChat.ts`에서 오늘 분량 여부를 넘긴다**

첫 메시지를 만들기 전에 이미 읽는 프로필과 나란히 오늘 `daily_tasks` 여부를 읽는다(`fetchDailyTasks(date, date)`, 실패하면 `false`). 첫 메시지가 늦어지지 않게 `Promise.all`에 함께 넣는다.

- [ ] **Step 5: 테스트와 타입 체크가 통과하는지 확인한다**

Run: `cd Frontend && npm test && npm run build && npm run lint`
Expected: PASS

- [ ] **Step 6: 커밋**

```bash
git add Frontend/src/libs/welcome.ts Frontend/src/libs/welcome.test.ts Frontend/src/hooks/useChat.ts
git commit -m "feat: 하루 첫 메시지에 최소 분량 안내"
```

---

### Task 8: 문서와 기록

**Files:**
- Modify: `SERVICE_FLOW.md`(채팅 흐름에 목표 완독일 절 추가), `CLAUDE.md`(`chat` 설명의 `action` 종류·의도 목록), `docs/superpowers/plans/2026-10-27-roadmap.md`(이 항목에 결과 적기), `History/README.md`
- Create: `History/2026-12-09-채팅-목표-완독일.md`

- [ ] **Step 1: `SERVICE_FLOW.md`에 흐름을 적는다**

교재 추가 절 옆에 같은 깊이로: 말하는 예, 되묻는 경우(교재·총 분량·회독·날짜), 날짜 범위, 빡빡함 재확인, 저장과 "내일부터", 없는 교재는 추가와 함께 저장, 밀린 목표일은 창이 맡는다는 한 줄.

- [ ] **Step 2: `CLAUDE.md`를 맞춘다**

`chat` 설명에 `book_target` 의도와 `action` 종류, 목표일 저장·재분배가 `_shared/replan.ts`의 `fromTomorrowBookIds`를 쓴다는 것, 첫 메시지의 최소 분량 안내를 더한다.

- [ ] **Step 3: 로드맵과 History를 적는다**

로드맵의 "채팅으로 교재별 목표 완독일 정하기"에 2026-12-09 결과와 설계·계획 링크를 더한다. History 파일에는 무엇을 만들었는지, 리뷰에서 나온 지적(오늘 분량이 사라지는 문제)과 마이그레이션 없이 푼 방법, 사용자 결정(접근 A, 밀린 목표일은 창 유지, 빡빡해도 그대로 저장)을 적고 `History/README.md` 목록에 넣는다.

- [ ] **Step 4: 확인**

Run: `cd Backend && npm test`
Run: `cd Frontend && npm test && npm run build && npm run lint && npm run format:check`
Expected: PASS

- [ ] **Step 5: 커밋**

```bash
git add SERVICE_FLOW.md CLAUDE.md docs/superpowers/plans/2026-10-27-roadmap.md History/
git commit -m "docs: 채팅 목표 완독일 흐름과 기록"
```
