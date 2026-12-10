import { assertEquals, assertNotEquals } from "jsr:@std/assert";
import {
  askText,
  type BookAddAction,
  bookAddEdit,
  bookAddReply,
  type BookDraft,
  type BookPatch,
  CHOICE_EXPIRED_TEXT,
  type CompleteDraft,
  completeDraft,
  confirmAnswer,
  confirmText,
  EDIT_TEXT,
  EMPTY_DRAFT,
  isDuplicateTitle,
  mergeDraft,
  missingFields,
  parseBookAddAction,
  roundTargetsFor,
  savedText,
  targetRoundsFor,
  toTitle,
} from "./bookDraft.ts";
import type { BookRef } from "./analysis.ts";

const complete: CompleteDraft = {
  subject: "korean",
  title: "봉투모의고사",
  unit: "session",
  total_units: 20,
  target_rounds: 1,
};

Deno.test("mergeDraft: patch의 null 아닌 값만 덮어쓴다", () => {
  const base: BookDraft = {
    ...EMPTY_DRAFT,
    subject: "korean",
    title: "봉투모의고사",
  };
  const merged = mergeDraft(base, {
    subject: null,
    title: null,
    unit: "session",
    total_units: 20,
    target_rounds: null,
  });
  assertEquals(merged, {
    subject: "korean",
    title: "봉투모의고사",
    unit: "session",
    total_units: 20,
    target_rounds: 1,
  });
  assertEquals(mergeDraft(base, null), base);
});

const other: BookDraft = {
  subject: "korean",
  title: "기출",
  unit: "session",
  total_units: 20,
  target_rounds: 3,
};

Deno.test("mergeDraft: 다른 교재를 통째로 말하면 초안을 비우고 시작", () => {
  assertEquals(
    mergeDraft(other, {
      subject: "english",
      title: "단어장",
      unit: "day",
      total_units: 60,
      target_rounds: null,
    }),
    {
      subject: "english",
      title: "단어장",
      unit: "day",
      total_units: 60,
      target_rounds: 1,
    },
  );
});

Deno.test("mergeDraft: 제목만 바꾸면 나머지는 유지", () => {
  assertEquals(
    mergeDraft(other, {
      subject: null,
      title: "기출 모의",
      unit: null,
      total_units: null,
      target_rounds: null,
    }),
    { ...other, title: "기출 모의" },
  );
});

Deno.test("mergeDraft: 회독만 말하면 회독만 바뀜", () => {
  assertEquals(
    mergeDraft(other, {
      subject: null,
      title: null,
      unit: null,
      total_units: null,
      target_rounds: 4,
    }),
    { ...other, target_rounds: 4 },
  );
});

Deno.test("missingFields: 순서와 amount", () => {
  assertEquals(missingFields(EMPTY_DRAFT), ["subject", "title", "amount"]);
  assertEquals(missingFields({ ...EMPTY_DRAFT, unit: "day" }), [
    "subject",
    "title",
    "amount",
  ]);
  assertEquals(
    missingFields({
      ...EMPTY_DRAFT,
      subject: "korean",
      title: "a",
      unit: "day",
      total_units: 3,
    }),
    [],
  );
});

Deno.test("completeDraft: 범위 밖이면 null", () => {
  assertEquals(completeDraft({ ...complete, title: "가".repeat(21) }), null);
  assertEquals(completeDraft({ ...complete, total_units: 1001 }), null);
  assertEquals(completeDraft({ ...complete, target_rounds: 11 }), {
    ...complete,
    target_rounds: 1,
  });
  assertEquals(completeDraft({ ...complete, subject: null } as never), null);
  assertEquals(completeDraft(complete), complete);
});

Deno.test("confirmAnswer", () => {
  for (const t of ["응", "네!", " 추가해 줘~ ", "ㅇㅇ"]) {
    assertEquals(confirmAnswer(t), "yes");
  }
  assertEquals(confirmAnswer("아니요."), "no");
  for (const t of ["아니 3회독이야", "응 근데 3회독", "좋아요 고마워"]) {
    assertEquals(confirmAnswer(t), null);
  }
});

Deno.test("askText", () => {
  assertEquals(
    askText({ ...EMPTY_DRAFT, subject: "korean", title: "봉투모의고사" }, [
      "amount",
    ]),
    "국어 「봉투모의고사」 교재를 추가할게요.\n\n어떤 단위로 모두 몇 개인지 알려 주세요. 예) 20회분, 12챕터, Day 30",
  );
  assertEquals(
    askText({ ...EMPTY_DRAFT, title: "봉투모의고사" }, ["subject"]),
    "「봉투모의고사」 교재를 추가할게요.\n\n어느 과목 교재인가요?",
  );
  assertEquals(
    askText(EMPTY_DRAFT, ["subject", "title", "amount"]),
    "교재를 추가할게요.\n\n어느 과목 교재인가요?\n교재 이름을 20자 안으로 알려 주세요. 예) 보건행정 기본서\n어떤 단위로 모두 몇 개인지 알려 주세요. 예) 20회분, 12챕터, Day 30",
  );
});

Deno.test("confirmText", () => {
  const base = "이렇게 추가할까요?\n국어 · 봉투모의고사 · 20회 · 1회독";
  assertEquals(confirmText(complete, false, null), base);
  assertEquals(
    confirmText(complete, true, null),
    base + "\n같은 이름의 교재가 이미 있어요.",
  );
  assertEquals(
    confirmText({ ...complete, unit: "day", total_units: 60 }, false, null),
    "이렇게 추가할까요?\n국어 · 봉투모의고사 · Day 60 · 1회독",
  );
});

Deno.test("고정 문구", () => {
  assertEquals(EDIT_TEXT, "어떤 걸 고칠까요? 예) 3회독이야, 30회분이야");
});

Deno.test("savedText", () => {
  const first = "국어 「봉투모의고사」 20회, 3회독을 추가했어요.";
  const d = { ...complete, target_rounds: 3 };
  assertEquals(
    savedText(
      d,
      { kind: "planned", today: { start_unit: 1, end_unit: 2 } },
      null,
    ),
    first +
      "\n\n시험 전날까지 분량을 다시 나눴어요. 오늘은 1–2회차예요.",
  );
  assertEquals(
    savedText(d, { kind: "planned", today: null }, null),
    first + "\n\n시험 전날까지 분량을 다시 나눴어요.",
  );
  assertEquals(
    savedText(d, { kind: "no_exam" }, null),
    first +
      "\n\n시험일을 정하면 분량을 나눠 드려요. 메뉴의 '공부 설정 변경'에서 정할 수 있어요.",
  );
  assertEquals(savedText(d, { kind: "failed" }, null), first);
  const passed = savedText(d, { kind: "exam_passed" }, null);
  assertEquals(
    passed,
    first +
      "\n\n시험일이 이미 지나서 분량은 나누지 않았어요. 시험일을 바꾸면 나눠 드려요. 메뉴의 '공부 설정 변경'에서 바꿀 수 있어요.",
  );
  assertNotEquals(passed, savedText(d, { kind: "no_exam" }, null));
});

Deno.test("CHOICE_EXPIRED_TEXT", () => {
  assertEquals(
    CHOICE_EXPIRED_TEXT,
    "이 확인은 끝났어요. 추가할 교재를 다시 말해 주세요.",
  );
});

Deno.test("completeDraft: 경계값", () => {
  for (const total_units of [1, 1000]) {
    assertEquals(
      completeDraft({ ...complete, total_units })?.total_units,
      total_units,
    );
  }
  for (const total_units of [0, 1001]) {
    assertEquals(completeDraft({ ...complete, total_units }), null);
  }
  for (const target_rounds of [1, 10]) {
    assertEquals(
      completeDraft({ ...complete, target_rounds })?.target_rounds,
      target_rounds,
    );
  }
  for (const target_rounds of [0, 11]) {
    assertEquals(
      completeDraft({ ...complete, target_rounds })?.target_rounds,
      1,
    );
  }
});

// 초안 제목은 completeDraft(toTitle)가 이미 다듬었다. 등록된 교재 제목만 앞뒤 공백을 지워 비교한다
Deno.test("isDuplicateTitle", () => {
  const books = [
    { subject: "korean", title: " 봉투모의고사 " },
  ] as BookRef[];
  assertEquals(isDuplicateTitle(complete, books), true);
  assertEquals(
    isDuplicateTitle({ ...complete, subject: "english" }, books),
    false,
  );
});

Deno.test("missingFields: 범위 밖 값은 빠진 것, completeDraft와 어긋나지 않는다", () => {
  const long = { ...complete, title: "가".repeat(21) };
  assertEquals(missingFields(long), ["title"]);
  const many = { ...complete, total_units: 1500 };
  assertEquals(missingFields(many), ["amount"]);
  const rounds = { ...complete, target_rounds: 11 };
  assertEquals(missingFields(rounds), []);
  assertEquals(completeDraft(rounds)?.target_rounds, 1);
});

Deno.test("toTitle: 안의 공백·줄바꿈은 한 칸으로", () => {
  assertEquals(toTitle("봉투\n모의고사"), "봉투 모의고사");
  assertEquals(toTitle("  봉투 \t\n  모의고사 "), "봉투 모의고사");
  assertEquals(toTitle("  \n "), null);
});

Deno.test("parseBookAddAction: target은 회독과 날짜가 모두 맞을 때만 받는다", () => {
  const base = { kind: "book_add", step: "confirm", draft: complete };
  const ok = parseBookAddAction({
    ...base,
    target: { round: 2, date: "2026-12-31" },
  });
  assertEquals(ok?.target, { round: 2, date: "2026-12-31" });
  // 없거나 틀리면 칸을 두지 않는다
  for (
    const bad of [
      undefined,
      null,
      "x",
      {},
      { round: 2 },
      { date: "2026-12-31" },
      { round: 0, date: "2026-12-31" },
      { round: 11, date: "2026-12-31" },
      { round: 1.5, date: "2026-12-31" },
      { round: 2, date: "2026-02-30" },
      { round: 2, date: "12월 31일" },
    ]
  ) {
    const parsed = parseBookAddAction({ ...base, target: bad });
    assertEquals(parsed?.kind, "book_add");
    assertEquals(parsed !== null && "target" in parsed, false);
  }
});

Deno.test("parseBookAddAction: target의 round는 null이어도 받는다(회독을 말하지 않음)", () => {
  const base = { kind: "book_add", step: "ask", draft: EMPTY_DRAFT };
  const parsed = parseBookAddAction({
    ...base,
    target: { round: null, date: "2026-12-31" },
  });
  assertEquals(parsed?.target, { round: null, date: "2026-12-31" });
});

Deno.test("parseBookAddAction: target이 없어도 읽힌다(기존 저장분과 호환)", () => {
  const parsed = parseBookAddAction({
    kind: "book_add",
    step: "confirm",
    draft: complete,
  });
  assertEquals(parsed?.kind, "book_add");
  assertEquals(parsed !== null && "target" in parsed, false);
  assertEquals(parsed?.draft, complete);
});

Deno.test("parseBookAddAction: target의 틀린 날짜는 null이라 칸을 두지 않는다", () => {
  const parsed = parseBookAddAction({
    kind: "book_add",
    step: "confirm",
    draft: complete,
    target: { round: null, date: "2026-13-01" },
  });
  assertEquals(parsed?.kind, "book_add");
  assertEquals(parsed !== null && "target" in parsed, false);
});

Deno.test("confirmText: target이 있으면 목표일 줄이 붙는다", () => {
  const base = "이렇게 추가할까요?\n국어 · 봉투모의고사 · 20회 · 1회독";
  assertEquals(
    confirmText(complete, false, { round: 1, date: "2026-12-31" }),
    base + "\n1회독 목표일은 12월 31일로 함께 정해요.",
  );
  // 회독을 말하지 않았으면 1회독 목표일
  assertEquals(
    confirmText(complete, false, { round: null, date: "2026-12-31" }),
    base + "\n1회독 목표일은 12월 31일로 함께 정해요.",
  );
  // 목표 회독이 target 회독보다 작으면 올린 회독으로 보여 준다
  assertEquals(
    confirmText(complete, true, { round: 2, date: "2026-12-31" }),
    "이렇게 추가할까요?\n국어 · 봉투모의고사 · 20회 · 2회독" +
      "\n2회독 목표일은 12월 31일로 함께 정해요." +
      "\n같은 이름의 교재가 이미 있어요.",
  );
});

Deno.test("savedText: target이 있으면 목표일도 알린다", () => {
  const first = "국어 「봉투모의고사」 20회, 2회독을 추가했어요." +
    "\n2회독 목표일은 12월 31일로 정했어요.";
  const target = { round: 2, date: "2026-12-31" };
  // 저장된 값(targetRoundsFor로 올린 회독)을 받는다
  const saved = {
    ...complete,
    target_rounds: targetRoundsFor(complete, target),
  };
  assertEquals(
    savedText(saved, { kind: "failed" }, target),
    first,
  );
  assertEquals(
    savedText(saved, { kind: "planned", today: null }, target),
    first + "\n\n시험 전날까지 분량을 다시 나눴어요.",
  );
  assertEquals(
    savedText(complete, { kind: "no_exam" }, {
      round: null,
      date: "2026-12-31",
    }),
    "국어 「봉투모의고사」 20회, 1회독을 추가했어요." +
      "\n1회독 목표일은 12월 31일로 정했어요." +
      "\n\n시험일을 정하면 분량을 나눠 드려요. 메뉴의 '공부 설정 변경'에서 정할 수 있어요.",
  );
});

Deno.test("targetRoundsFor: target.round가 target_rounds보다 크면 올린 값", () => {
  assertEquals(targetRoundsFor(complete, null), 1);
  assertEquals(
    targetRoundsFor(complete, { round: null, date: "2026-12-31" }),
    1,
  );
  assertEquals(targetRoundsFor(complete, { round: 1, date: "2026-12-31" }), 1);
  assertEquals(targetRoundsFor(complete, { round: 2, date: "2026-12-31" }), 2);
  const three = { ...complete, target_rounds: 3 };
  assertEquals(targetRoundsFor(three, { round: 2, date: "2026-12-31" }), 3);
});

Deno.test("roundTargetsFor: round 칸까지 null로 채우고 그 칸에 날짜(nextRoundTargets와 같은 규칙)", () => {
  assertEquals(roundTargetsFor(null), []);
  assertEquals(roundTargetsFor({ round: null, date: "2026-12-31" }), [
    "2026-12-31",
  ]);
  assertEquals(roundTargetsFor({ round: 1, date: "2026-12-31" }), [
    "2026-12-31",
  ]);
  assertEquals(roundTargetsFor({ round: 3, date: "2026-12-31" }), [
    null,
    null,
    "2026-12-31",
  ]);
});

Deno.test("roundTargetsFor: 길이가 targetRoundsFor를 넘지 않는다(DB check)", () => {
  for (const round of [null, 1, 2, 5, 10]) {
    const target = { round, date: "2026-12-31" };
    assertEquals(
      roundTargetsFor(target).length <= targetRoundsFor(complete, target),
      true,
    );
  }
});

const EMPTY_PATCH: BookPatch = {
  subject: null,
  title: null,
  unit: null,
  total_units: null,
  target_rounds: null,
};
const target = { round: 2, date: "2026-12-31" };
const ask: BookAddAction = {
  kind: "book_add",
  step: "ask",
  draft: { ...EMPTY_DRAFT, title: "새 교재" },
  target,
};

Deno.test("bookAddReply: 되묻기 action이 target을 이어 간다", () => {
  const { action } = bookAddReply(
    ask,
    { ...EMPTY_PATCH, subject: "korean" },
    [],
  );
  assertEquals(action.step, "ask");
  assertEquals(action.target, target);
});

Deno.test("bookAddReply: 확인 action이 target을 이어 가고 문구에 목표일이 있다", () => {
  const { text, action } = bookAddReply(
    ask,
    { ...EMPTY_PATCH, subject: "korean", unit: "session", total_units: 20 },
    [],
  );
  assertEquals(action.step, "confirm");
  assertEquals(action.target, target);
  assertEquals(text.includes("2회독 목표일은 12월 31일로 함께 정해요."), true);
});

Deno.test("bookAddReply: 받아 둔 target이 없으면 칸을 두지 않는다", () => {
  const { target: _t, ...noTarget } = ask;
  const { action } = bookAddReply(noTarget, null, []);
  assertEquals("target" in action, false);
  assertEquals(bookAddReply(null, null, []).action.step, "ask");
});

Deno.test("bookAddEdit: 아니 칩은 target을 들고 고치는 단계로 돌아간다", () => {
  const confirm: BookAddAction = {
    kind: "book_add",
    step: "confirm",
    draft: complete,
    target,
  };
  const { text, action } = bookAddEdit(confirm);
  assertEquals(text, EDIT_TEXT);
  assertEquals(action, { ...confirm, step: "edit" });
  assertEquals(action.target, target);
});

const confirmPending: BookAddAction = {
  kind: "book_add",
  step: "confirm",
  draft: complete,
  target,
};

Deno.test("bookAddReply: 확인 단계에서 회독을 고치면 target.round가 그 값을 따른다", () => {
  const { text, action } = bookAddReply(
    confirmPending,
    { ...EMPTY_PATCH, target_rounds: 1 },
    [],
  );
  assertEquals(action.step, "confirm");
  assertEquals(action.target, { round: 1, date: "2026-12-31" });
  assertEquals(action.draft.target_rounds, 1);
  assertEquals(text.includes("· 1회독\n1회독 목표일은 12월 31일로"), true);
  // 더 큰 회독으로 고쳐도 따른다
  const up = bookAddReply(
    confirmPending,
    { ...EMPTY_PATCH, target_rounds: 3 },
    [],
  );
  assertEquals(up.action.target?.round, 3);
});

Deno.test("bookAddReply: 회독을 말하지 않은 말은 target.round를 그대로 둔다", () => {
  const { action } = bookAddReply(
    confirmPending,
    { ...EMPTY_PATCH, total_units: 30 },
    [],
  );
  assertEquals(action.target, target);
  assertEquals(bookAddReply(confirmPending, null, []).action.target, target);
});

Deno.test("bookAddReply: 다른 교재를 통째로 말하면 target을 버린다", () => {
  const { text, action } = bookAddReply(
    confirmPending,
    {
      subject: "english",
      title: "능률보카",
      unit: "session",
      total_units: 300,
      target_rounds: null,
    },
    [],
  );
  assertEquals(action.draft.title, "능률보카");
  assertEquals(action.step, "confirm");
  assertEquals("target" in action, false);
  assertEquals(text.includes("목표일"), false);
  // 되묻기 단계에서도 같다
  const ask2 = bookAddReply(
    confirmPending,
    { ...EMPTY_PATCH, subject: "english", title: "능률보카" },
    [],
  );
  assertEquals(ask2.action.step, "ask");
  assertEquals("target" in ask2.action, false);
  assertEquals(ask2.text.includes("목표일"), false);
});

Deno.test("bookAddReply: 제목만 고치면 같은 교재라 target을 이어 간다", () => {
  const { action } = bookAddReply(
    confirmPending,
    { ...EMPTY_PATCH, title: "새 제목" },
    [],
  );
  assertEquals(action.draft.title, "새 제목");
  assertEquals(action.target, target);
});
