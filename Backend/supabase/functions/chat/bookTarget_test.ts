import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert";
import {
  type BookTargetDraft,
  checkTargetDate,
  dailyAmount,
  EMPTY_TARGET_DRAFT,
  isTight,
  matchBook,
  mergeTarget,
  parseBookTargetAction,
  pickRound,
  remainingUnits,
  type TargetBook,
  targetConfirmText,
  targetSavedText,
  toTargetDate,
} from "./bookTarget.ts";

function makeBook(patch: Partial<TargetBook> = {}): TargetBook {
  return {
    id: "b1",
    subject: "health_admin",
    title: "보건행정 기본서",
    unit: "session",
    total_units: 60,
    current_round: 1,
    current_unit: 10,
    target_rounds: 1,
    daily_amount: null,
    round_targets: [],
    ...patch,
  };
}

function makeDraft(patch: Partial<BookTargetDraft> = {}): BookTargetDraft {
  return { ...EMPTY_TARGET_DRAFT, ...patch };
}

const NULL_PATCH = {
  book_id: null,
  title: null,
  total_units: null,
  round: null,
  date: null,
};

Deno.test("toTargetDate: YYYY-MM-DD만 받는다", () => {
  assertEquals(toTargetDate("2026-12-31"), "2026-12-31");
  assertEquals(toTargetDate("12/31"), null);
  assertEquals(toTargetDate(20261231), null);
  // 모양만 맞고 없는 날짜는 받지 않는다
  assertEquals(toTargetDate("2026-02-30"), null);
  assertEquals(toTargetDate("2026-13-01"), null);
});

Deno.test("mergeTarget: 말한 항목만 덮고 다른 교재를 말하면 초안을 비운다", () => {
  const base = makeDraft({
    book_id: "b1",
    title: "보건행정 기본서",
    total_units: 60,
    round: 2,
    date: "2026-12-31",
  });
  // 날짜만 말하면 나머지는 그대로
  assertEquals(
    mergeTarget(base, { ...NULL_PATCH, date: "2027-01-10" }),
    { ...base, date: "2027-01-10" },
  );
  // patch가 null이면 그대로
  assertEquals(mergeTarget(base, null), base);
  // 제목이 바뀌고 총 분량도 오면 다른 교재: round·date만 남는다
  assertEquals(
    mergeTarget(base, {
      ...NULL_PATCH,
      title: "공중보건 기본서",
      total_units: 40,
    }),
    {
      book_id: null,
      title: "공중보건 기본서",
      total_units: 40,
      round: 2,
      date: "2026-12-31",
    },
  );
  // 제목만 바뀌면 옛 book_id와 총 분량이 새 제목을 이기지 않게 둘 다 비운다
  assertEquals(
    mergeTarget(base, { ...NULL_PATCH, title: "보건행정 요약서" }),
    {
      ...base,
      book_id: null,
      title: "보건행정 요약서",
      total_units: null,
    },
  );
  // 새 book_id를 함께 말하면 그 값을 쓴다
  assertEquals(
    mergeTarget(base, {
      ...NULL_PATCH,
      book_id: "b2",
      title: "보건행정 요약서",
    }).book_id,
    "b2",
  );
  // 같은 제목을 다시 말하면 book_id를 비우지 않는다
  assertEquals(
    mergeTarget(base, { ...NULL_PATCH, title: "보건행정 기본서" }),
    base,
  );
});

Deno.test("matchBook: book_id가 목록에 있으면 그 교재", () => {
  const a = makeBook({ id: "a", title: "가" });
  const b = makeBook({ id: "b", title: "나" });
  const m = matchBook(makeDraft({ book_id: "b", title: "가" }), [a, b]);
  assertEquals(m, { kind: "found", book: b });
});

Deno.test("matchBook: 제목이 같은 교재가 둘이면 ambiguous", () => {
  const a = makeBook({ id: "a", total_units: 60 });
  const b = makeBook({ id: "b", total_units: 40 });
  const m = matchBook(makeDraft({ title: "보건행정 기본서" }), [a, b]);
  assertEquals(m, { kind: "ambiguous", candidates: [a, b] });
});

Deno.test("matchBook: 제목이 같은 교재가 둘인데 총 분량으로 하나면 found", () => {
  const a = makeBook({ id: "a", total_units: 60 });
  const b = makeBook({ id: "b", total_units: 40 });
  const m = matchBook(
    makeDraft({ title: "보건행정  기본서 ", total_units: 40 }),
    [a, b],
  );
  assertEquals(m, { kind: "found", book: b });
});

Deno.test("matchBook: 제목이 하나만 맞으면 found", () => {
  const a = makeBook({ id: "a" });
  const b = makeBook({ id: "b", title: "공중보건 기본서" });
  const m = matchBook(makeDraft({ title: "공중보건 기본서" }), [a, b]);
  assertEquals(m, { kind: "found", book: b });
});

Deno.test("matchBook: 제목이 목록에 없으면 unknown", () => {
  const m = matchBook(makeDraft({ title: "없는 교재" }), [makeBook()]);
  assertEquals(m, { kind: "unknown" });
  // book_id가 목록에 없어도 제목으로 찾는다
  const byTitle = matchBook(
    makeDraft({ book_id: "zzz", title: "보건행정 기본서" }),
    [makeBook()],
  );
  assertEquals(byTitle.kind, "found");
});

Deno.test("matchBook: 제목도 book_id도 없으면 no_title", () => {
  assertEquals(matchBook(makeDraft(), [makeBook()]), { kind: "no_title" });
});

Deno.test("pickRound: 말한 회독이 있으면 그 회독", () => {
  const book = makeBook({ target_rounds: 3, current_round: 1 });
  assertEquals(
    pickRound(book, makeDraft({ round: 2 })),
    { kind: "ok", round: 2, raiseRounds: null },
  );
  assertEquals(
    pickRound(book, makeDraft({ round: 1 })),
    { kind: "ok", round: 1, raiseRounds: null },
  );
});

Deno.test("pickRound: 회독을 말하지 않고 지금 회독이 안 끝났으면 지금 회독", () => {
  const book = makeBook({
    current_round: 2,
    current_unit: 5,
    target_rounds: 2,
  });
  assertEquals(
    pickRound(book, makeDraft()),
    { kind: "ok", round: 2, raiseRounds: null },
  );
});

Deno.test("pickRound: 회독을 말하지 않고 지금 회독을 끝냈으면 confirm_next", () => {
  const book = makeBook({ current_round: 1, current_unit: 60 });
  assertEquals(
    pickRound(book, makeDraft()),
    { kind: "confirm_next", round: 2 },
  );
});

Deno.test("pickRound: 이미 끝난 회독을 말하면 past", () => {
  const book = makeBook({
    current_round: 2,
    current_unit: 5,
    target_rounds: 3,
  });
  assertEquals(
    pickRound(book, makeDraft({ round: 1 })),
    { kind: "past", said: 1, suggest: 2 },
  );
  // 제안은 회독을 말하지 않았을 때의 규칙을 따른다
  const finished = makeBook({ current_round: 2, current_unit: 60 });
  assertEquals(
    pickRound(finished, makeDraft({ round: 1 })),
    { kind: "past", said: 1, suggest: 3 },
  );
});

Deno.test("pickRound: 목표 회독 수보다 큰 회독이면 raiseRounds가 그 값", () => {
  const book = makeBook({ target_rounds: 1 });
  assertEquals(
    pickRound(book, makeDraft({ round: 3 })),
    { kind: "ok", round: 3, raiseRounds: 3 },
  );
  // 안 끝난 지금 회독이 목표 안이면 올리지 않는다
  assertEquals(
    pickRound(book, makeDraft({ round: 1 })),
    { kind: "ok", round: 1, raiseRounds: null },
  );
});

Deno.test("checkTargetDate: 오늘·어제는 past", () => {
  const book = makeBook();
  const today = "2026-12-09";
  assertEquals(
    checkTargetDate(book, 1, "2026-12-09", today, null),
    { kind: "past" },
  );
  assertEquals(
    checkTargetDate(book, 1, "2026-12-08", today, null),
    { kind: "past" },
  );
  // 내일부터는 받는다
  assertEquals(checkTargetDate(book, 1, "2026-12-10", today, null), null);
});

Deno.test("checkTargetDate: 시험일 당일 이후는 after_exam", () => {
  const book = makeBook();
  const today = "2026-12-09";
  const exam = "2027-03-01";
  assertEquals(
    checkTargetDate(book, 1, "2027-03-01", today, exam),
    { kind: "after_exam", examDate: exam },
  );
  assertEquals(
    checkTargetDate(book, 1, "2027-03-05", today, exam),
    { kind: "after_exam", examDate: exam },
  );
  // 시험 전날은 받는다
  assertEquals(checkTargetDate(book, 1, "2027-02-28", today, exam), null);
});

Deno.test("checkTargetDate: 앞 회독 목표일보다 이르면 before_round", () => {
  const book = makeBook({
    target_rounds: 3,
    round_targets: ["2026-12-31", null, null],
  });
  assertEquals(
    checkTargetDate(book, 2, "2026-12-20", "2026-12-09", null),
    { kind: "before_round", round: 1, date: "2026-12-31" },
  );
  // 같은 날은 받는다
  assertEquals(
    checkTargetDate(book, 2, "2026-12-31", "2026-12-09", null),
    null,
  );
  // 비어 있는 칸은 건너뛰고 마지막으로 채운 앞 칸과 견준다
  const gap = makeBook({
    target_rounds: 3,
    round_targets: ["2026-12-20", null, null],
  });
  assertEquals(
    checkTargetDate(gap, 3, "2026-12-15", "2026-12-09", null),
    { kind: "before_round", round: 1, date: "2026-12-20" },
  );
});

Deno.test("checkTargetDate: 뒤 회독 목표일보다 늦으면 after_round", () => {
  const book = makeBook({
    target_rounds: 3,
    round_targets: [null, null, "2027-01-31"],
  });
  assertEquals(
    checkTargetDate(book, 1, "2027-02-10", "2026-12-09", null),
    { kind: "after_round", round: 3, date: "2027-01-31" },
  );
  assertEquals(
    checkTargetDate(book, 1, "2027-01-20", "2026-12-09", null),
    null,
  );
});

Deno.test("checkTargetDate: 이미 지난 뒤 회독 목표일은 없는 것으로 본다", () => {
  const book = makeBook({
    target_rounds: 2,
    round_targets: [null, "2026-11-30"],
  });
  assertEquals(
    checkTargetDate(book, 1, "2026-12-20", "2026-12-09", null),
    null,
  );
  // 오늘인 목표일도 지난 것으로 본다
  const todayTarget = makeBook({
    target_rounds: 2,
    round_targets: [null, "2026-12-09"],
  });
  assertEquals(
    checkTargetDate(todayTarget, 1, "2026-12-20", "2026-12-09", null),
    null,
  );
});

Deno.test("checkTargetDate: 시험일이 없으면 상한을 보지 않는다", () => {
  assertEquals(
    checkTargetDate(makeBook(), 1, "2035-01-01", "2026-12-09", null),
    null,
  );
});

Deno.test("remainingUnits: 그 회독 끝까지 남은 분량", () => {
  assertEquals(remainingUnits(makeBook(), 1), 50);
  const done = makeBook({ current_round: 2, current_unit: 0 });
  assertEquals(remainingUnits(done, 2), 60);
  // 뒤 회독이면 그 회독 끝까지 이어 붙인 분량
  assertEquals(remainingUnits(makeBook(), 2), 110);
  // 이미 끝낸 회독은 0
  assertEquals(remainingUnits(done, 1), 0);
});

Deno.test("dailyAmount: 남은 분량을 내일부터 목표일까지 날 수로 올려 나눈다", () => {
  const book = makeBook();
  assertEquals(dailyAmount(book, 1, "2026-12-19", "2026-12-09"), 5);
  assertEquals(dailyAmount(book, 1, "2026-12-18", "2026-12-09"), 6);
  // 남은 분량이 없으면 0
  const done = makeBook({ current_round: 2, current_unit: 0 });
  assertEquals(dailyAmount(done, 1, "2026-12-19", "2026-12-09"), 0);
});

Deno.test("isTight: 총 분량의 1/7을 넘으면 true", () => {
  const book = makeBook({ total_units: 60 });
  assertEquals(isTight(book, 8), false);
  assertEquals(isTight(book, 9), true);
  assertEquals(isTight(book, 1), false);
});

Deno.test("targetConfirmText: 하루 분량이 들어간다", () => {
  const text = targetConfirmText(
    makeBook(),
    1,
    "2026-12-19",
    5,
    false,
    null,
  );
  assertStringIncludes(text, "보건행정 기본서");
  assertStringIncludes(text, "1회독");
  assertStringIncludes(text, "12월 19일");
  assertStringIncludes(text, "내일부터 하루 5회씩");
  assert(!text.includes("빡빡"));
  assert(!text.includes("올려"));
});

Deno.test("targetConfirmText: 빡빡하면 재확인 줄이 붙는다", () => {
  const loose = targetConfirmText(makeBook(), 1, "2026-12-19", 5, false, null);
  const tight = targetConfirmText(makeBook(), 1, "2026-12-12", 17, true, null);
  assertStringIncludes(tight, "하루 17회");
  assertStringIncludes(tight, "빡빡");
  assert(!loose.includes("빡빡"));
});

Deno.test("targetConfirmText: 목표 회독을 올릴 때 그 줄이 붙는다", () => {
  const text = targetConfirmText(makeBook(), 3, "2027-02-01", 5, false, 3);
  assertStringIncludes(text, "목표 회독을 3회독으로 올려요");
});

Deno.test("targetSavedText: 내일 분량이 있으면 알린다 / 없으면 그 줄을 뺀다", () => {
  const book = makeBook();
  const withTomorrow = targetSavedText(
    book,
    1,
    "2026-12-19",
    { start_unit: 11, end_unit: 15 },
    null,
  );
  assertStringIncludes(withTomorrow, "12월 19일");
  assertStringIncludes(withTomorrow, "내일은 11–15회");
  const without = targetSavedText(book, 1, "2026-12-19", null, null);
  assertStringIncludes(without, "다시 나눴어요");
  assert(!without.includes("내일은"));
  // 나누지 못한 경우는 나눴다고 말하지 않는다
  for (const skipped of ["no_exam", "exam_passed", "failed"] as const) {
    const text = targetSavedText(book, 1, "2026-12-19", null, skipped);
    assertStringIncludes(text, "12월 19일");
    assert(!text.includes("다시 나눴어요"));
  }
});

Deno.test("parseBookTargetAction: 모르는 모양·틀린 날짜는 null로 돌린다", () => {
  assertEquals(parseBookTargetAction(null), null);
  assertEquals(parseBookTargetAction({ kind: "book_add", step: "ask" }), null);
  assertEquals(
    parseBookTargetAction({ kind: "book_target", step: "done" }),
    null,
  );
  const ok = parseBookTargetAction({
    kind: "book_target",
    step: "confirm",
    draft: {
      book_id: "b1",
      title: " 보건행정  기본서 ",
      total_units: 60,
      round: 2,
      date: "2026-12-31",
    },
  });
  assertEquals(ok, {
    kind: "book_target",
    step: "confirm",
    draft: {
      book_id: "b1",
      title: "보건행정 기본서",
      total_units: 60,
      round: 2,
      date: "2026-12-31",
    },
  });
  // 틀린 칸만 null, draft가 없어도 빈 초안
  const bad = parseBookTargetAction({
    kind: "book_target",
    step: "ask",
    draft: {
      book_id: 7,
      title: 3,
      total_units: 0,
      round: 99,
      date: "12/31",
    },
  });
  assertEquals(bad, {
    kind: "book_target",
    step: "ask",
    draft: EMPTY_TARGET_DRAFT,
  });
  assertEquals(
    parseBookTargetAction({ kind: "book_target", step: "edit" })?.draft,
    EMPTY_TARGET_DRAFT,
  );
});
