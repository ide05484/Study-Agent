import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert";
import {
  type BookTargetDraft,
  checkTargetDate,
  confirmTarget,
  dailyAmount,
  EMPTY_TARGET_DRAFT,
  isTight,
  matchBook,
  mergeTarget,
  nextRoundTargets,
  parseBookTargetAction,
  pickRound,
  planTargetReply,
  remainingUnits,
  type TargetBook,
  targetConfirmText,
  targetSavedText,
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

Deno.test("matchBook: 같은 이름 교재가 둘이면 book_id만으로 정하지 않고 ambiguous", () => {
  const a = makeBook({ id: "a", total_units: 60 });
  const b = makeBook({ id: "b", total_units: 40 });
  // 총 분량을 말하지 않았거나 어느 교재와도 맞지 않으면 되묻는다
  assertEquals(
    matchBook(makeDraft({ book_id: "a", title: "보건행정 기본서" }), [a, b]),
    { kind: "ambiguous", candidates: [a, b] },
  );
  assertEquals(
    matchBook(makeDraft({ book_id: "a", total_units: 50 }), [a, b]),
    { kind: "ambiguous", candidates: [a, b] },
  );
});

Deno.test("matchBook: 같은 이름 교재가 둘이어도 book_id와 맞는 총 분량이면 found", () => {
  const a = makeBook({ id: "a", total_units: 60 });
  const b = makeBook({ id: "b", total_units: 40 });
  assertEquals(
    matchBook(makeDraft({ book_id: "a", total_units: 60 }), [a, b]),
    { kind: "found", book: a },
  );
  // 되묻고 나서 다른 교재의 총 분량을 말하면 그 교재로 간다(옛 book_id가 남아 있어도 되풀이해 묻지 않는다)
  assertEquals(
    matchBook(makeDraft({ book_id: "a", total_units: 40 }), [a, b]),
    { kind: "found", book: b },
  );
});

Deno.test("matchBook: 같은 이름 교재가 없으면 book_id만으로 found", () => {
  const a = makeBook({ id: "a", title: "가" });
  const b = makeBook({ id: "b", title: "나" });
  assertEquals(matchBook(makeDraft({ book_id: "a" }), [a, b]), {
    kind: "found",
    book: a,
  });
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

const TODAY = "2026-12-09";
const EXAM = "2027-03-01";

Deno.test("planTargetReply: 교재·회독·날짜가 다 있으면 confirm", () => {
  const book = makeBook();
  const r = planTargetReply(
    [book],
    makeDraft({ title: "보건행정 기본서", date: "2026-12-31" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "confirm");
  if (r.kind !== "confirm") return;
  assertEquals(r.book, book);
  assertEquals(r.round, 1);
  assertEquals(r.date, "2026-12-31");
  assertEquals(r.raiseRounds, null);
  // 칩이 응이면 같은 값으로 다시 계산되도록 교재와 회독을 초안에 박아 둔다
  assertEquals(
    r.draft,
    makeDraft({
      book_id: "b1",
      title: "보건행정 기본서",
      round: 1,
      date: "2026-12-31",
    }),
  );
  // 남은 50회를 내일부터 12월 31일까지 22일로 나눈 하루 3회
  assertStringIncludes(r.text, "내일부터 하루 3회씩");
  assert(!r.text.includes("빡빡"));
});

Deno.test("planTargetReply: 회독이 목표 회독보다 크면 올리는 줄이 붙고 빡빡하면 재확인한다", () => {
  const book = makeBook({ target_rounds: 1 });
  const r = planTargetReply(
    [book],
    makeDraft({ title: "보건행정 기본서", round: 2, date: "2026-12-20" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "confirm");
  if (r.kind !== "confirm") return;
  assertEquals(r.round, 2);
  assertEquals(r.raiseRounds, 2);
  assertStringIncludes(r.text, "목표 회독을 2회독으로 올려요");
  // 남은 110회를 11일에 나눠 하루 10회(60의 1/7을 넘는다)
  assertStringIncludes(r.text, "빡빡");
});

Deno.test("planTargetReply: 날짜가 없으면 날짜를 묻는다", () => {
  const r = planTargetReply(
    [makeBook()],
    makeDraft({ title: "보건행정 기본서" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "ask");
  if (r.kind !== "ask") return;
  assertStringIncludes(r.text, "언제까지");
  assertStringIncludes(r.text, "「보건행정 기본서」");
  // 찾은 교재는 초안에 박아 다음 말에서 흔들리지 않게 한다. 회독은 말한 것만 둔다
  assertEquals(
    r.draft,
    makeDraft({ book_id: "b1", title: "보건행정 기본서" }),
  );
});

Deno.test("planTargetReply: 교재를 말하지 않았으면 교재를 묻는다", () => {
  const r = planTargetReply(
    [makeBook()],
    makeDraft({ date: "2026-12-31" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "ask");
  if (r.kind !== "ask") return;
  assertStringIncludes(r.text, "어느 교재");
  assertEquals(r.draft, makeDraft({ date: "2026-12-31" }));
});

Deno.test("planTargetReply: 같은 이름 교재가 둘이면 총 분량을 묻는다", () => {
  const a = makeBook({ id: "a", total_units: 60 });
  const b = makeBook({ id: "b", total_units: 40 });
  const draft = makeDraft({ title: "보건행정 기본서", date: "2026-12-31" });
  const r = planTargetReply([a, b], draft, TODAY, EXAM);
  assertEquals(r.kind, "ask");
  if (r.kind !== "ask") return;
  assertStringIncludes(r.text, "총 분량");
  assertStringIncludes(r.text, "60회");
  assertStringIncludes(r.text, "40회");
  assertEquals(r.draft, draft);
  // 총 분량을 말하면 그 교재로 이어 간다
  const next = planTargetReply(
    [a, b],
    { ...draft, total_units: 40 },
    TODAY,
    EXAM,
  );
  assertEquals(next.kind, "confirm");
  if (next.kind === "confirm") assertEquals(next.book.id, "b");
});

Deno.test("planTargetReply: 목록에 없는 교재면 to_book_add", () => {
  const r = planTargetReply(
    [makeBook()],
    makeDraft({ title: "없는 교재", round: 2, date: "2026-12-31" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "to_book_add");
  if (r.kind !== "to_book_add") return;
  assertEquals(r.target, { round: 2, date: "2026-12-31" });
  assertStringIncludes(r.text, "「없는 교재」");
  assertStringIncludes(r.text, "12월 31일");
  // 회독을 말하지 않았으면 null로 넘긴다
  const noRound = planTargetReply(
    [makeBook()],
    makeDraft({ title: "없는 교재", date: "2026-12-31" }),
    TODAY,
    EXAM,
  );
  assertEquals(
    noRound.kind === "to_book_add" && noRound.target,
    { round: null, date: "2026-12-31" },
  );
});

Deno.test("planTargetReply: 목록에 없는 교재라도 날짜가 없거나 범위 밖이면 날짜부터 묻는다", () => {
  const none = planTargetReply(
    [makeBook()],
    makeDraft({ title: "없는 교재" }),
    TODAY,
    EXAM,
  );
  assertEquals(none.kind, "ask");
  if (none.kind === "ask") assertStringIncludes(none.text, "언제까지");
  const past = planTargetReply(
    [makeBook()],
    makeDraft({ title: "없는 교재", date: "2026-12-01" }),
    TODAY,
    EXAM,
  );
  assertEquals(past.kind, "ask");
  if (past.kind === "ask") {
    assertStringIncludes(past.text, "내일부터");
    assertEquals(past.draft.date, null);
  }
  const late = planTargetReply(
    [makeBook()],
    makeDraft({ title: "없는 교재", date: "2027-03-02" }),
    TODAY,
    EXAM,
  );
  assertEquals(late.kind, "ask");
  if (late.kind === "ask") assertStringIncludes(late.text, "시험일");
});

Deno.test("planTargetReply: 날짜가 범위 밖이면 이유를 말하고 다시 묻는다", () => {
  const book = makeBook();
  const past = planTargetReply(
    [book],
    makeDraft({ title: "보건행정 기본서", date: "2026-12-09" }),
    TODAY,
    EXAM,
  );
  assertEquals(past.kind, "ask");
  if (past.kind === "ask") {
    assertStringIncludes(past.text, "내일부터");
    // 틀린 날짜는 비워 다음 말에서 새 날짜를 받는다
    assertEquals(past.draft.date, null);
    assertEquals(past.draft.book_id, "b1");
  }
  const late = planTargetReply(
    [book],
    makeDraft({ title: "보건행정 기본서", date: "2027-03-01" }),
    TODAY,
    EXAM,
  );
  assertEquals(late.kind, "ask");
  if (late.kind === "ask") assertStringIncludes(late.text, "3월 1일");
  // 앞 회독 목표일보다 이른 날짜
  const early = planTargetReply(
    [makeBook({ target_rounds: 2, round_targets: ["2026-12-31", null] })],
    makeDraft({ title: "보건행정 기본서", round: 2, date: "2026-12-20" }),
    TODAY,
    EXAM,
  );
  assertEquals(early.kind, "ask");
  if (early.kind === "ask") {
    assertStringIncludes(early.text, "1회독 목표일이 12월 31일");
    assertEquals(early.draft.round, 2);
  }
});

Deno.test("planTargetReply: 회독을 말하지 않고 지금 회독을 끝냈고 날짜가 있으면 곧장 다음 회독 confirm", () => {
  const book = makeBook({ current_unit: 60, target_rounds: 2 });
  const r = planTargetReply(
    [book],
    makeDraft({ title: "보건행정 기본서", date: "2026-12-31" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "confirm");
  if (r.kind !== "confirm") return;
  assertEquals(r.round, 2);
  assertEquals(r.draft.round, 2);
  assertEquals(r.raiseRounds, null);
  // 왜 그 회독인지를 먼저 말하고, 확인 문구가 이어진다
  assertStringIncludes(r.text, "1회독은 이미 끝났으니 2회독 목표일로 볼게요");
  assertStringIncludes(r.text, "이렇게 정할까요?");
  assertStringIncludes(r.text, "2회독을 12월 31일까지");
});

Deno.test("planTargetReply: 이미 있던 목표일을 바꾸면 무엇에서 바꾸는지 밝힌다", () => {
  const book = makeBook({
    current_unit: 25,
    target_rounds: 3,
    round_targets: ["2027-01-31"],
  });
  const r = planTargetReply(
    [book],
    makeDraft({ title: "보건행정 기본서", round: 1, date: "2027-02-28" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "confirm");
  if (r.kind !== "confirm") return;
  assertStringIncludes(r.text, "1회독 목표일을 1월 31일에서 2월 28일로 미뤄요");
  // 저장 뒤 채팅에 남는 문구에도 적는다
  assertStringIncludes(
    targetSavedText(book, 1, "2027-02-28", null, null),
    "1회독 목표일을 1월 31일에서 2월 28일로 미뤘어요",
  );
});

Deno.test("planTargetReply: 목표일을 당기면 당긴다고 말한다", () => {
  const book = makeBook({
    current_unit: 25,
    target_rounds: 3,
    round_targets: ["2027-02-28"],
  });
  const r = planTargetReply(
    [book],
    makeDraft({ title: "보건행정 기본서", round: 1, date: "2027-01-31" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "confirm");
  if (r.kind !== "confirm") return;
  assertStringIncludes(r.text, "1회독 목표일을 2월 28일에서 1월 31일로 당겨요");
});

Deno.test("planTargetReply: 목표일이 없던 회독이면 바꾼다는 말을 넣지 않는다", () => {
  const book = makeBook({ target_rounds: 3 });
  const r = planTargetReply(
    [book],
    makeDraft({ title: "보건행정 기본서", round: 1, date: "2027-02-28" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "confirm");
  if (r.kind !== "confirm") return;
  assertEquals(r.text.includes("에서"), false);
  assertStringIncludes(
    targetSavedText(book, 1, "2027-02-28", null, null),
    "1회독 목표일을 2월 28일로 정했어요",
  );
});

Deno.test("planTargetReply: 회독을 말하지 않고 지금 회독을 쓰면 진도로 그 이유를 밝힌다", () => {
  const book = makeBook({ current_round: 2, current_unit: 7, target_rounds: 3 });
  const r = planTargetReply(
    [book],
    makeDraft({ title: "보건행정 기본서", date: "2026-12-31" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "confirm");
  if (r.kind !== "confirm") return;
  assertEquals(r.round, 2);
  // 개수("하루 1회")와 헷갈리지 않게 위치는 "회차"로 적는다
  assertStringIncludes(r.text, "2회독은 7회차까지 하셨어요. 2회독 목표일로 볼게요");
  assertStringIncludes(r.text, "이렇게 정할까요?");
});

Deno.test("planTargetReply: 시작하지 않은 회독이면 그렇게 밝힌다", () => {
  const book = makeBook({ current_round: 2, current_unit: 0, target_rounds: 3 });
  const r = planTargetReply(
    [book],
    makeDraft({ title: "보건행정 기본서", date: "2026-12-31" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "confirm");
  if (r.kind !== "confirm") return;
  assertStringIncludes(r.text, "2회독은 아직 시작하지 않았어요");
});

Deno.test("planTargetReply: 1회독만 보는 교재는 회독 설명을 붙이지 않는다", () => {
  const r = planTargetReply(
    [makeBook({ target_rounds: 1 })],
    makeDraft({ title: "보건행정 기본서", date: "2026-12-31" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "confirm");
  if (r.kind !== "confirm") return;
  assertEquals(r.text.startsWith("이렇게 정할까요?"), true);
});

Deno.test("planTargetReply: 회독을 말했으면 회독 설명을 붙이지 않는다", () => {
  const r = planTargetReply(
    [makeBook({ current_round: 2, current_unit: 7, target_rounds: 3 })],
    makeDraft({ title: "보건행정 기본서", round: 2, date: "2026-12-31" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "confirm");
  if (r.kind !== "confirm") return;
  assertEquals(r.text.startsWith("이렇게 정할까요?"), true);
});

Deno.test("planTargetReply: 지금 회독을 끝냈는데 날짜가 없으면 다음 회독임을 밝히고 날짜를 묻는다", () => {
  const book = makeBook({ current_unit: 60, target_rounds: 2 });
  const r = planTargetReply(
    [book],
    makeDraft({ title: "보건행정 기본서" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "ask");
  if (r.kind !== "ask") return;
  assertStringIncludes(r.text, "1회독은 이미 끝났으니 2회독 목표일로 볼게요");
  assertStringIncludes(r.text, "언제까지");
  // 초안의 회독은 말한 그대로 두고, 다음 말에서 같은 규칙으로 이어 간다
  assertEquals(r.draft.round, null);
  const next = planTargetReply(
    [book],
    { ...r.draft, date: "2026-12-31" },
    TODAY,
    EXAM,
  );
  assertEquals(next.kind, "confirm");
  if (next.kind === "confirm") assertEquals(next.round, 2);
});

Deno.test("planTargetReply: 다음 회독이 목표 회독 수를 넘으면 올리는 줄이 붙는다", () => {
  const book = makeBook({ current_unit: 60, target_rounds: 1 });
  const r = planTargetReply(
    [book],
    makeDraft({ title: "보건행정 기본서", date: "2026-12-31" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "confirm");
  if (r.kind !== "confirm") return;
  assertEquals(r.round, 2);
  assertEquals(r.raiseRounds, 2);
  assertStringIncludes(r.text, "목표 회독을 2회독으로 올려요");
});

Deno.test("planTargetReply: 이미 지난 회독을 말하고 날짜가 있으면 곧장 다음 회독 confirm", () => {
  const book = makeBook({
    current_round: 2,
    current_unit: 5,
    target_rounds: 3,
  });
  const r = planTargetReply(
    [book],
    makeDraft({ title: "보건행정 기본서", round: 1, date: "2026-12-31" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "confirm");
  if (r.kind !== "confirm") return;
  assertEquals(r.round, 2);
  assertEquals(r.draft.round, 2);
  assertStringIncludes(r.text, "1회독은 이미 지났으니 2회독 목표일로 볼게요");
  assertStringIncludes(r.text, "2회독을 12월 31일까지");
});

Deno.test("planTargetReply: 이미 지난 회독을 말했는데 날짜가 없으면 다음 회독임을 밝히고 날짜를 묻는다", () => {
  const book = makeBook({
    current_round: 2,
    current_unit: 5,
    target_rounds: 3,
  });
  const r = planTargetReply(
    [book],
    makeDraft({ title: "보건행정 기본서", round: 1 }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "ask");
  if (r.kind !== "ask") return;
  assertStringIncludes(r.text, "1회독은 이미 지났으니 2회독 목표일로 볼게요");
  assertStringIncludes(r.text, "언제까지");
  // 지난 회독을 말한 그대로 두어 다음 말에서도 같은 알림이 붙는다
  assertEquals(r.draft.round, 1);
});

Deno.test("planTargetReply: 회독을 정한 뒤 날짜가 범위 밖이어도 그 회독임을 밝힌다", () => {
  const book = makeBook({ current_unit: 60, target_rounds: 2 });
  const r = planTargetReply(
    [book],
    makeDraft({ title: "보건행정 기본서", date: "2026-12-09" }),
    TODAY,
    EXAM,
  );
  assertEquals(r.kind, "ask");
  if (r.kind !== "ask") return;
  assertStringIncludes(r.text, "2회독 목표일로 볼게요");
  assertStringIncludes(r.text, "내일부터");
  assertEquals(r.draft.date, null);
});

// 확인 칩이 떴을 때 사용자가 본 초안(회독이 박혀 있다)
const confirmedDraft = makeDraft({
  book_id: "b1",
  title: "보건행정 기본서",
  round: 1,
  date: "2026-12-31",
});

Deno.test("confirmTarget: 확인한 회독·날짜와 같으면 저장한다", () => {
  const book = makeBook();
  const c = confirmTarget([book], confirmedDraft, TODAY, EXAM);
  assertEquals(c, {
    kind: "save",
    book,
    round: 1,
    date: "2026-12-31",
    raiseRounds: null,
  });
});

Deno.test("confirmTarget: 확인한 뒤 그 회독을 끝냈으면 저장하지 않고 바뀐 회독으로 다시 확인한다", () => {
  // 채팅 밖에서 1회독을 마쳐 "1회독 12/31"이 더는 맞지 않는다
  const book = makeBook({ current_unit: 60, target_rounds: 2 });
  const c = confirmTarget([book], confirmedDraft, TODAY, EXAM);
  assertEquals(c.kind, "again");
  if (c.kind !== "again" || c.reply.kind !== "confirm") {
    throw new Error("새 확인을 기대했어요");
  }
  assertEquals(c.reply.round, 2);
  assertEquals(c.reply.draft.round, 2);
  // 왜 바뀌었는지 안내가 사용자에게 간다
  assertStringIncludes(
    c.reply.text,
    "1회독은 이미 지났으니 2회독 목표일로 볼게요",
  );
  assertStringIncludes(c.reply.text, "이렇게 정할까요?");
});

Deno.test("confirmTarget: 교재가 사라졌거나 날짜가 범위 밖이 되면 그 되묻기로 돌린다", () => {
  const gone = confirmTarget([], confirmedDraft, TODAY, EXAM);
  assertEquals(gone.kind, "again");
  // 제목은 남아 있으니 없는 교재로 보고 교재 추가로 넘긴다
  if (gone.kind === "again") assertEquals(gone.reply.kind, "to_book_add");
  // 시험일이 앞당겨져 목표일이 시험 이후가 됐다
  const late = confirmTarget([makeBook()], confirmedDraft, TODAY, "2026-12-20");
  assertEquals(late.kind, "again");
  if (late.kind === "again") assertEquals(late.reply.kind, "ask");
});

Deno.test("confirmTarget: 회독이 null인 초안은 날짜만 비교해 저장한다", () => {
  const book = makeBook();
  const c = confirmTarget(
    [book],
    { ...confirmedDraft, round: null },
    TODAY,
    EXAM,
  );
  assertEquals(c.kind, "save");
});

Deno.test("nextRoundTargets: 빈 배열에 3회독 목표일을 넣으면 [null, null, date]", () => {
  assertEquals(
    nextRoundTargets(makeBook({ round_targets: [] }), 3, "2027-02-01"),
    [null, null, "2027-02-01"],
  );
});

Deno.test("nextRoundTargets: 기존 값은 그대로 두고 그 칸만 바꾼다", () => {
  const book = makeBook({
    target_rounds: 3,
    round_targets: ["2026-12-31", "2027-01-31", null],
  });
  assertEquals(
    nextRoundTargets(book, 2, "2027-01-20"),
    ["2026-12-31", "2027-01-20", null],
  );
  // 원본은 바꾸지 않는다
  assertEquals(book.round_targets, ["2026-12-31", "2027-01-31", null]);
  // 뒤 칸은 길이를 늘리지 않는다
  assertEquals(
    nextRoundTargets(
      makeBook({ round_targets: ["2026-12-31"] }),
      1,
      "2026-12-25",
    ),
    ["2026-12-25"],
  );
});
