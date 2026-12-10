import { assertEquals, assertStringIncludes } from "jsr:@std/assert";
import type { BookRef } from "./analysis.ts";
import { analysisInstructions, bundleInput } from "./analysisPrompt.ts";
import type { BookTargetDraft } from "./bookTarget.ts";
import { EMPTY_DRAFT } from "./bookDraft.ts";

Deno.test("bundleInput: 하나면 그대로, 둘 이상이면 번호를 붙인다", () => {
  assertEquals(bundleInput(["a"]), "a");
  assertEquals(
    bundleInput(["국어 2챕터", "아, 3개"]),
    "1. 국어 2챕터\n2. 아, 3개",
  );
});

Deno.test("bundleInput: 최근 10개까지만 쓴다", () => {
  const all = Array.from({ length: 11 }, (_, i) => `m${i + 1}`);
  const lines = bundleInput(all).split("\n");
  assertEquals(lines.length, 10);
  assertEquals(lines[0], "1. m2");
  assertEquals(lines[9], "10. m11");
});

Deno.test("bundleInput: 4000자를 넘으면 뒤에서부터 채워 앞 메시지가 빠진다", () => {
  const long = "가".repeat(2500);
  const out = bundleInput([long, "중간", long.slice(0, 1500)]);
  assertEquals(out.includes(long), false);
  assertStringIncludes(out, "중간");
  assertEquals(out.length <= 4000, true);
});

const args = ["2026-11-23", null] as const;

Deno.test("analysisInstructions: asked에 따라 직전 질문 지침", () => {
  const tA = analysisInstructions([], args[0], null, "time_available", false);
  assertStringIncludes(tA, "study_time이 아니다");
  assertEquals(tA.includes("순공시간이다"), false);
  const sT = analysisInstructions([], args[0], null, "study_time", false);
  assertStringIncludes(sT, "순공시간이다");
  assertStringIncludes(sT, "시간이 없는 답");
  assertEquals(sT.includes("study_time이 아니다"), false);
  const none = analysisInstructions([], args[0], null, null, false);
  assertEquals(none.includes("study_time이 아니다"), false);
  assertEquals(none.includes("순공시간이다"), false);
});

Deno.test("analysisInstructions: bundled일 때만 묶음 지침", () => {
  const on = analysisInstructions([], args[0], null, null, true);
  assertStringIncludes(on, "뒤 메시지가 앞 메시지를 고치거나 덧붙인다");
  const off = analysisInstructions([], args[0], null, null, false);
  assertEquals(
    off.includes("뒤 메시지가 앞 메시지를 고치거나 덧붙인다"),
    false,
  );
});

Deno.test("analysisInstructions: wrap_up 설명이 들어간다", () => {
  assertStringIncludes(
    analysisInstructions([], args[0], null, null, false),
    "wrap_up",
  );
});

const targetDraft: BookTargetDraft = {
  book_id: "b1",
  title: "보건행정 기본서",
  total_units: 60,
  round: null,
  date: null,
};

Deno.test("analysisInstructions: book_target 의도와 target 항목, entries 금지를 알린다", () => {
  const t = analysisInstructions([], args[0], null, null, false);
  assertStringIncludes(t, "book_target:");
  assertStringIncludes(t, "target:");
  assertStringIncludes(t, "YYYY-MM-DD");
  assertStringIncludes(
    t,
    "목표일 메시지에서 말한 총 분량·회독은 entries에 넣지 않는다",
  );
  assertStringIncludes(t, "교재 없이 일정 전반을 말하면 schedule");
});

Deno.test("analysisInstructions: 받아 둔 목표일 초안을 알린다", () => {
  const t = analysisInstructions(
    [],
    args[0],
    { target: targetDraft },
    null,
    false,
  );
  assertStringIncludes(t, "받아 두는 목표일(아직 저장 전)");
  assertStringIncludes(t, "교재 보건행정 기본서");
  assertStringIncludes(t, "총량 60");
  assertStringIncludes(t, "회독 없음");
  assertStringIncludes(t, "날짜 없음");
  assertStringIncludes(t, "빠진 항목: 날짜");
  assertStringIncludes(t, "intent는 book_target");
  assertEquals(t.includes("받아 두는 교재(아직 저장 전)"), false);
});

Deno.test("analysisInstructions: 초안이 다 차 있으면 빠진 항목은 없음", () => {
  const t = analysisInstructions(
    [],
    args[0],
    { target: { ...targetDraft, round: 1, date: "2026-12-31" } },
    null,
    false,
  );
  assertStringIncludes(t, "회독 1");
  assertStringIncludes(t, "날짜 2026-12-31");
  assertStringIncludes(t, "빠진 항목: 없음");
});

Deno.test("analysisInstructions: 교재 초안은 교재 블록만, 초안이 없으면 둘 다 없다", () => {
  const book = analysisInstructions(
    [],
    args[0],
    { book: EMPTY_DRAFT },
    null,
    false,
  );
  assertStringIncludes(book, "받아 두는 교재(아직 저장 전)");
  assertEquals(book.includes("받아 두는 목표일(아직 저장 전)"), false);
  const none = analysisInstructions([], args[0], null, null, false);
  assertEquals(none.includes("받아 두는 교재(아직 저장 전)"), false);
  assertEquals(none.includes("받아 두는 목표일(아직 저장 전)"), false);
});

Deno.test("analysisInstructions: 교재 목록에 총 분량이 보인다", () => {
  const book: BookRef = {
    id: "b1",
    subject: "health_admin",
    title: "보건행정 기본서",
    unit: "session",
    total_units: 60,
    current_round: 1,
    current_unit: 15,
    target_rounds: 2,
    round_targets: [],
    daily_amount: null,
  };
  const t = analysisInstructions([book], args[0], null, null, false);
  assertStringIncludes(t, "b1 | 보건행정 | 보건행정 기본서 | 1/2회독 15/60회");
});

Deno.test("analysisInstructions: 목표일 초안에 book_id만 있으면 교재는 지정됨", () => {
  const t = analysisInstructions(
    [],
    args[0],
    { target: { ...targetDraft, title: null, total_units: null } },
    null,
    false,
  );
  assertStringIncludes(t, "교재 지정됨");
  assertStringIncludes(t, "빠진 항목: 날짜");
  const none = analysisInstructions(
    [],
    args[0],
    { target: { ...targetDraft, book_id: null, title: null } },
    null,
    false,
  );
  assertStringIncludes(none, "교재 없음");
  assertStringIncludes(none, "빠진 항목: 교재, 날짜");
});

Deno.test("analysisInstructions: book_add와 book_target 경계, title은 목록 제목 그대로", () => {
  const t = analysisInstructions([], args[0], null, null, false);
  assertStringIncludes(
    t,
    "교재 목록에 없는 새 교재면 book_add, 목록에 있는 교재의 목표 완독일이면 book_target",
  );
  assertStringIncludes(t, "목록의 제목 그대로");
  assertEquals(t.includes("title: 말한 교재 이름. 20자"), false);
});
