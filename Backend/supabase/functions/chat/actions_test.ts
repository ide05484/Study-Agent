import { assertEquals } from "jsr:@std/assert";
import {
  type ChatAction,
  isConfirmAction,
  parseAction,
  studyTimeAskAction,
} from "./actions.ts";

const draft = {
  subject: "korean",
  title: "봉투모의고사",
  unit: "session",
  total_units: 20,
  target_rounds: 3,
} as const;

Deno.test("parseAction: book_add 정상 값은 그대로", () => {
  const action = { kind: "book_add", step: "confirm", draft } as const;
  assertEquals(parseAction(action), action);
});

Deno.test("parseAction: wrap_up confirm·study_time_ask·time_available_ask", () => {
  assertEquals(parseAction({ kind: "wrap_up", step: "confirm" }), {
    kind: "wrap_up",
    step: "confirm",
  });
  assertEquals(parseAction({ kind: "study_time_ask" }), {
    kind: "study_time_ask",
  });
  assertEquals(parseAction({ kind: "time_available_ask" }), {
    kind: "time_available_ask",
  });
});

Deno.test("parseAction: 틀린 모양은 null", () => {
  assertEquals(
    parseAction({ kind: "book_add", step: "done", draft: {} }),
    null,
  );
  assertEquals(parseAction({ kind: "wrap_up", step: "ask" }), null);
  assertEquals(parseAction({ kind: "x", step: "ask", draft: {} }), null);
  assertEquals(parseAction({ kind: "x" }), null);
  assertEquals(parseAction([]), null);
  assertEquals(parseAction("x"), null);
  assertEquals(parseAction(null), null);
});

Deno.test("parseAction: 틀린 항목만 null, 회독은 1", () => {
  const parsed = parseAction({
    kind: "book_add",
    step: "ask",
    draft: {
      subject: "math",
      title: "a",
      unit: "session",
      total_units: 5000,
      target_rounds: 99,
    },
  });
  assertEquals(parsed?.kind === "book_add" ? parsed.draft : null, {
    subject: null,
    title: "a",
    unit: "session",
    total_units: null,
    target_rounds: 1,
  });
});

Deno.test("isConfirmAction", () => {
  const book = (step: "ask" | "confirm"): ChatAction => ({
    kind: "book_add",
    step,
    draft,
  });
  assertEquals(isConfirmAction(book("confirm")), true);
  assertEquals(isConfirmAction({ kind: "wrap_up", step: "confirm" }), true);
  assertEquals(isConfirmAction(book("ask")), false);
  assertEquals(isConfirmAction({ kind: "study_time_ask" }), false);
  assertEquals(isConfirmAction(null), false);
});

Deno.test("studyTimeAskAction: 초안이 없으면 순공시간 되묻기", () => {
  assertEquals(studyTimeAskAction(null), { kind: "study_time_ask" });
});

Deno.test("studyTimeAskAction: 확인 단계 초안은 고치는 단계로 돌린다", () => {
  assertEquals(
    studyTimeAskAction({ kind: "book_add", step: "confirm", draft }),
    { kind: "book_add", step: "edit", draft },
  );
});

Deno.test("studyTimeAskAction: 묻는·고치는 단계 초안은 그대로", () => {
  for (const step of ["ask", "edit"] as const) {
    assertEquals(
      studyTimeAskAction({ kind: "book_add", step, draft }),
      { kind: "book_add", step, draft },
    );
  }
});

const targetDraft = {
  book_id: "b1",
  title: "보건행정 기본서",
  total_units: 60,
  round: 1,
  date: "2026-12-31",
} as const;

Deno.test("parseAction: book_target action을 읽는다", () => {
  for (const step of ["ask", "confirm", "edit"] as const) {
    const action = { kind: "book_target", step, draft: targetDraft } as const;
    assertEquals(parseAction(action), action);
  }
});

Deno.test("parseAction: 틀린 book_target은 null", () => {
  assertEquals(
    parseAction({ kind: "book_target", step: "done", draft: targetDraft }),
    null,
  );
  assertEquals(parseAction({ kind: "book_target", draft: targetDraft }), null);
});

Deno.test("parseAction: book_target의 틀린 항목만 null", () => {
  const parsed = parseAction({
    kind: "book_target",
    step: "ask",
    draft: { ...targetDraft, date: "2026-02-30", round: 99 },
  });
  assertEquals(
    parsed?.kind === "book_target" ? parsed.draft : null,
    { ...targetDraft, date: null, round: null },
  );
});

Deno.test("isConfirmAction: book_target confirm만 true", () => {
  const target = (step: "ask" | "confirm" | "edit"): ChatAction => ({
    kind: "book_target",
    step,
    draft: targetDraft,
  });
  assertEquals(isConfirmAction(target("confirm")), true);
  assertEquals(isConfirmAction(target("ask")), false);
  assertEquals(isConfirmAction(target("edit")), false);
});

Deno.test("studyTimeAskAction: 받아 둔 목표일 초안도 confirm이면 edit으로 돌린다", () => {
  const held = {
    kind: "book_target",
    step: "confirm",
    draft: targetDraft,
  } as const;
  assertEquals(studyTimeAskAction(held), { ...held, step: "edit" });
  const asking = { ...held, step: "ask" } as const;
  assertEquals(studyTimeAskAction(asking), asking);
});

Deno.test("parseAction: book_add의 target을 검증한다", () => {
  const base = { kind: "book_add", step: "confirm", draft } as const;
  const target = { round: 2, date: "2026-12-31" };
  assertEquals(parseAction({ ...base, target }), { ...base, target });
  // 한 칸이라도 틀리면 target은 없는 것으로 본다
  for (
    const bad of [
      { round: 0, date: "2026-12-31" },
      { round: 2, date: "2026-02-30" },
      { round: 2 },
      { date: "2026-12-31" },
      "x",
      null,
    ]
  ) {
    assertEquals(parseAction({ ...base, target: bad }), base);
  }
});
