import { toTargetDate } from "../_shared/date.ts";
import { type Subject, SUBJECT_LABELS } from "../_shared/subjects.ts";
import type { BookUnit } from "../_shared/units.ts";
import {
  type BookPatch,
  toRounds,
  toSubject,
  toTitle,
  toTotalUnits,
  toUnit,
} from "./bookDraft.ts";
import type { BookTargetPatch } from "./bookTarget.ts";

// LLM 분석 결과를 믿지 않고 검증하는 순수 모듈. OpenAI·Supabase를 import하지 않는다.

export const INTENTS = [
  "study_log",
  "study_time",
  "schedule",
  "book_add",
  "book_target",
  "question",
  "usage",
] as const;
export type Intent = typeof INTENTS[number];

export interface BookRef {
  id: string;
  subject: Subject;
  title: string;
  unit: BookUnit;
  total_units: number;
  current_round: number;
  current_unit: number;
  target_rounds: number;
  // 회독별 목표일(없으면 null)과 하루 최소 분량
  round_targets: (string | null)[];
  daily_amount: number | null;
}

export interface StudyEntry {
  subject: Subject;
  book_id: string | null;
  round: number | null;
  start_unit: number | null;
  end_unit: number | null;
  questions_solved: number | null;
  questions_wrong: number | null;
}

export interface StudyTimeReport {
  minutes: number;
  add: boolean;
  day: "today" | "yesterday";
}

export const KNOWLEDGE = ["mental", "time"] as const;
export type Knowledge = typeof KNOWLEDGE[number];

export interface StudyTip {
  subject: Subject | null;
  content: string;
}

export interface Analysis {
  intent: Intent;
  subject: Subject | null;
  entries: StudyEntry[];
  studyTime: StudyTimeReport | null;
  studyTimeInvalid: boolean;
  studyTip: StudyTip | null;
  knowledge: Knowledge[];
  book: BookPatch | null;
  target: BookTargetPatch | null;
  wrapUp: boolean;
}

const SUBJECTS = Object.keys(SUBJECT_LABELS) as Subject[];
const MIN_STUDY_MINUTES = 1;
const MAX_STUDY_MINUTES = 1080;
export const MAX_TIP_LENGTH = 200;

const nullable = (type: string) => ({ type: [type, "null"] });

const ENTRY_SCHEMA = {
  type: "object",
  properties: {
    subject: { type: "string", enum: SUBJECTS },
    book_id: nullable("string"),
    round: nullable("integer"),
    start_unit: nullable("integer"),
    end_unit: nullable("integer"),
    questions_solved: nullable("integer"),
    questions_wrong: nullable("integer"),
  },
  required: [
    "subject",
    "book_id",
    "round",
    "start_unit",
    "end_unit",
    "questions_solved",
    "questions_wrong",
  ],
  additionalProperties: false,
};

const STUDY_TIME_SCHEMA = {
  type: ["object", "null"],
  properties: {
    minutes: { type: "integer" },
    add: { type: "boolean" },
    day: { type: "string", enum: ["today", "yesterday"] },
  },
  required: ["minutes", "add", "day"],
  additionalProperties: false,
};

const STUDY_TIP_SCHEMA = {
  type: ["object", "null"],
  properties: {
    subject: { type: ["string", "null"], enum: [...SUBJECTS, null] },
    content: { type: "string" },
  },
  required: ["subject", "content"],
  additionalProperties: false,
};

const BOOK_SCHEMA = {
  type: ["object", "null"],
  properties: {
    subject: { type: ["string", "null"], enum: [...SUBJECTS, null] },
    title: nullable("string"),
    unit: {
      type: ["string", "null"],
      enum: ["day", "chapter", "session", null],
    },
    total_units: nullable("integer"),
    target_rounds: nullable("integer"),
  },
  required: ["subject", "title", "unit", "total_units", "target_rounds"],
  additionalProperties: false,
};

const TARGET_SCHEMA = {
  type: ["object", "null"],
  properties: {
    book_id: nullable("string"),
    title: nullable("string"),
    total_units: nullable("integer"),
    round: nullable("integer"),
    date: nullable("string"),
  },
  required: ["book_id", "title", "total_units", "round", "date"],
  additionalProperties: false,
};

export const ANALYSIS_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    intent: { type: "string", enum: INTENTS },
    subject: { type: ["string", "null"], enum: [...SUBJECTS, null] },
    entries: { type: "array", items: ENTRY_SCHEMA },
    study_time: STUDY_TIME_SCHEMA,
    study_tip: STUDY_TIP_SCHEMA,
    knowledge: { type: "array", items: { type: "string", enum: KNOWLEDGE } },
    book: BOOK_SCHEMA,
    target: TARGET_SCHEMA,
    wrap_up: { type: "boolean" },
  },
  required: [
    "intent",
    "subject",
    "entries",
    "study_time",
    "study_tip",
    "knowledge",
    "book",
    "target",
    "wrap_up",
  ],
  additionalProperties: false,
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isSubject = (v: unknown): v is Subject =>
  typeof v === "string" && (SUBJECTS as string[]).includes(v);

const isIntent = (v: unknown): v is Intent =>
  typeof v === "string" && (INTENTS as readonly string[]).includes(v);

// min 이상 정수만, 아니면 null
const intAtLeast = (v: unknown, min: number): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= min ? v : null;

// inferBook이 false면 book_id를 말하지 않은 entry에 교재를 짐작해 붙이지 않는다
function parseEntry(
  v: unknown,
  books: BookRef[],
  inferBook: boolean,
): StudyEntry | null {
  if (!isRecord(v) || !isSubject(v.subject)) return null;
  const subject = v.subject;

  const sameSubject = books.filter((b) => b.subject === subject);
  let book: BookRef | null = typeof v.book_id === "string"
    ? sameSubject.find((b) => b.id === v.book_id) ?? null
    : null;
  if (!book && inferBook && sameSubject.length === 1) book = sameSubject[0];

  let start = intAtLeast(v.start_unit, 1);
  let end = intAtLeast(v.end_unit, 1);
  if (start !== null && end !== null && start > end) {
    [start, end] = [end, start];
  }
  if (book) {
    if (start !== null && start > book.total_units) start = null;
    if (end !== null && end > book.total_units) end = null;
  }

  // 목표 밖 회독도 남긴다. 범위 판정은 resolvePosition이 한다(진도를 바꾸지 않음)
  const round = book ? intAtLeast(v.round, 1) : null;

  const solved = intAtLeast(v.questions_solved, 0);
  let wrong = intAtLeast(v.questions_wrong, 0);
  if (wrong !== null && solved !== null && wrong > solved) wrong = null;

  if (start === null && end === null && solved === null && wrong === null) {
    return null;
  }
  return {
    subject,
    book_id: book?.id ?? null,
    round,
    start_unit: start,
    end_unit: end,
    questions_solved: solved,
    questions_wrong: wrong,
  };
}

// study_time이 없으면 undefined, 범위 밖이면 null
function parseStudyTime(v: unknown): StudyTimeReport | null | undefined {
  if (v === null || v === undefined) return undefined;
  if (!isRecord(v)) return null;
  const { minutes } = v;
  if (
    typeof minutes !== "number" || !Number.isInteger(minutes) ||
    minutes < MIN_STUDY_MINUTES || minutes > MAX_STUDY_MINUTES
  ) return null;
  return {
    minutes,
    add: typeof v.add === "boolean" ? v.add : false,
    day: v.day === "yesterday" ? "yesterday" : "today",
  };
}

// 내용이 없거나 길이가 맞지 않으면 null. 팁 과목이 없거나 틀리면 메시지 과목을 쓴다
function parseStudyTip(
  v: unknown,
  messageSubject: Subject | null,
): StudyTip | null {
  if (!isRecord(v) || typeof v.content !== "string") return null;
  const content = v.content.trim();
  if (content.length < 1 || content.length > MAX_TIP_LENGTH) return null;
  return {
    subject: isSubject(v.subject) ? v.subject : messageSubject,
    content,
  };
}

// 모르는 값과 중복을 빼고 KNOWLEDGE 순서로
function parseKnowledge(v: unknown): Knowledge[] {
  if (!Array.isArray(v)) return [];
  return KNOWLEDGE.filter((k) => v.includes(k));
}

// 틀린 항목은 null로 돌리고, 남은 항목이 없으면 null
function parseBook(v: unknown): BookPatch | null {
  if (!isRecord(v)) return null;
  const book: BookPatch = {
    subject: toSubject(v.subject),
    title: toTitle(v.title),
    unit: toUnit(v.unit),
    total_units: toTotalUnits(v.total_units),
    target_rounds: toRounds(v.target_rounds),
  };
  return Object.values(book).every((x) => x === null) ? null : book;
}

// 틀린 항목은 null로 돌리고, 남은 항목이 없으면 null. 교재 지목은 book_id나 제목으로만 한다
function parseTarget(v: unknown): BookTargetPatch | null {
  if (!isRecord(v)) return null;
  const target: BookTargetPatch = {
    book_id: typeof v.book_id === "string" && v.book_id.length > 0
      ? v.book_id
      : null,
    title: toTitle(v.title),
    total_units: toTotalUnits(v.total_units),
    round: toRounds(v.round),
    date: toTargetDate(v.date),
  };
  return Object.values(target).every((x) => x === null) ? null : target;
}

export function parseAnalysis(raw: unknown, books: BookRef[]): Analysis {
  const r = isRecord(raw) ? raw : {};
  let intent: Intent = isIntent(r.intent) ? r.intent : "question";
  const subject = isSubject(r.subject) ? r.subject : null;

  // 교재 추가 메시지의 숫자는 새 교재의 양일 수 있어, 기존 교재 하나로 짐작하지 않는다
  const inferBook = intent !== "book_add" && intent !== "book_target";
  // 목표일 말과 분량 보고가 섞일 수 있다("15~17강 했고 1회독은 12월 31일까지"). book_id가 명시된 분량 보고는 남기고,
  // book_id 없는 항목은 버린다. 짐작은 하지 않는다: "60회" 같은 총 분량이 진도로 들어가 current_unit이 틀어지면 안 된다.
  // (parseEntry는 inferBook이 false여도 book_id 없는 항목을 남기므로 book_target에서는 여기서 따로 거른다)
  const entries = Array.isArray(r.entries)
    ? r.entries
      .map((e) => parseEntry(e, books, inferBook))
      .filter((e): e is StudyEntry =>
        e !== null && (intent !== "book_target" || e.book_id !== null)
      )
    : [];

  const parsedTime = parseStudyTime(r.study_time);
  const studyTime = parsedTime ?? null;
  let studyTimeInvalid = parsedTime === null;

  if (intent === "study_log" && entries.length === 0) {
    intent = studyTime ? "study_time" : "question";
  }
  if (intent === "study_time" && parsedTime === undefined) {
    studyTimeInvalid = true;
  }

  return {
    intent,
    subject,
    entries,
    studyTime,
    studyTimeInvalid,
    studyTip: parseStudyTip(r.study_tip, subject),
    knowledge: parseKnowledge(r.knowledge),
    book: parseBook(r.book),
    target: parseTarget(r.target),
    wrapUp: r.wrap_up === true,
  };
}
