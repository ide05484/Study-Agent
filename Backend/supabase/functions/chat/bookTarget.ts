// 교재 목표 완독일 정하기의 순수 로직. OpenAI·Supabase를 import하지 않는다.
import { diffDays, monthDayLabel, toTargetDate } from "../_shared/date.ts";
import { completedUnits } from "../_shared/plan.ts";
import { SUBJECT_LABELS } from "../_shared/subjects.ts";
import { rangeLabel, withUnit } from "../_shared/units.ts";
import type { BookRef } from "./analysis.ts";
import { isRecord, toRounds, toTotalUnits } from "./bookDraft.ts";

// 회독별 목표일(round_targets)과 하루 최소 분량(daily_amount)까지 가진 교재
export type TargetBook = BookRef & {
  round_targets: (string | null)[];
  daily_amount: number | null;
};

export interface BookTargetDraft {
  book_id: string | null;
  title: string | null;
  // 같은 이름의 교재를 가를 때 쓴다
  total_units: number | null;
  round: number | null;
  date: string | null;
}

// 분석이 돌려주는 모양. 말하지 않은 것은 null
export type BookTargetPatch = {
  [K in keyof BookTargetDraft]: BookTargetDraft[K] | null;
};

export const EMPTY_TARGET_DRAFT: BookTargetDraft = {
  book_id: null,
  title: null,
  total_units: null,
  round: null,
  date: null,
};

export type BookTargetStep = "ask" | "confirm" | "edit";

export interface BookTargetAction {
  kind: "book_target";
  step: BookTargetStep;
  draft: BookTargetDraft;
}

const STEPS: readonly BookTargetStep[] = ["ask", "confirm", "edit"];

// 하루 분량이 총 분량의 1/7을 넘으면 빡빡하다고 보고 한 번 더 묻는다
export const TIGHT_UNITS_DIVISOR = 7;

function normalizeTitle(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return t.length > 0 ? t : null;
}

function toBookId(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

// DB jsonb는 믿지 않는다. 틀린 항목은 null로 돌린다
export function parseBookTargetAction(v: unknown): BookTargetAction | null {
  if (!isRecord(v) || v.kind !== "book_target") return null;
  const step = STEPS.find((s) => s === v.step);
  if (!step) return null;
  const d = isRecord(v.draft) ? v.draft : {};
  return {
    kind: "book_target",
    step,
    draft: {
      book_id: toBookId(d.book_id),
      title: normalizeTitle(d.title),
      total_units: toTotalUnits(d.total_units),
      round: toRounds(d.round),
      date: toTargetDate(d.date),
    },
  };
}

export function mergeTarget(
  base: BookTargetDraft,
  patch: BookTargetPatch | null,
): BookTargetDraft {
  if (!patch) return { ...base };
  // 다른 교재를 통째로 말하면(제목이 바뀌고 총 분량도 함께, 또는 다른 book_id) 교재 칸은 비운다.
  // 회독·날짜는 교재와 상관없이 말한 것이라 남긴다.
  // 제목이 바뀌었거나 다른 book_id를 말하면 교재 지목을 다시 한 것이라 교재 칸을 모두 비운다.
  // 옛 book_id나 총 분량이 남아 있으면 matchBook이 옛 교재를 고를 수 있다
  const titleChanged = patch.title !== null && base.title !== null &&
    patch.title !== base.title;
  const otherId = patch.book_id !== null && base.book_id !== null &&
    patch.book_id !== base.book_id;
  const from = titleChanged || otherId
    ? { ...base, book_id: null, title: null, total_units: null }
    : base;
  return {
    book_id: patch.book_id ?? from.book_id,
    title: patch.title ?? from.title,
    total_units: patch.total_units ?? from.total_units,
    round: patch.round ?? from.round,
    date: patch.date ?? from.date,
  };
}

export type BookMatch =
  | { kind: "found"; book: TargetBook }
  | { kind: "ambiguous"; candidates: TargetBook[] }
  | { kind: "unknown" }
  | { kind: "no_title" };

// 제목이 같은 교재들 중에서 고른다. 하나뿐이면 그 교재, 여럿이면 총 분량으로 가르고 못 가르면 ambiguous
function pickSameTitle(draft: BookTargetDraft, same: TargetBook[]): BookMatch {
  if (same.length === 1) return { kind: "found", book: same[0] };
  const bySize = same.filter((b) => b.total_units === draft.total_units);
  return bySize.length === 1
    ? { kind: "found", book: bySize[0] }
    : { kind: "ambiguous", candidates: same };
}

// book_id가 목록에 있으면 그 교재, 아니면 제목으로 찾는다. 같은 제목이 여럿이면 어느 길이든 총 분량으로 가른다.
// book_id만으로 정하지 않는 이유: 같은 이름 교재가 여럿일 때 LLM이 하나를 찍어도 사용자가 총 분량을 말한 적이 없으면
// 확인 문구에서 어느 교재인지 알아볼 수 없다(되묻는 쪽이 안전하다)
export function matchBook(
  draft: BookTargetDraft,
  books: TargetBook[],
): BookMatch {
  const byId = draft.book_id
    ? books.find((b) => b.id === draft.book_id)
    : undefined;
  if (byId) {
    const byIdTitle = normalizeTitle(byId.title);
    return pickSameTitle(
      draft,
      books.filter((b) => normalizeTitle(b.title) === byIdTitle),
    );
  }

  const title = normalizeTitle(draft.title);
  if (title === null) return { kind: "no_title" };
  const same = books.filter((b) => normalizeTitle(b.title) === title);
  return same.length === 0 ? { kind: "unknown" } : pickSameTitle(draft, same);
}

export type RoundPick =
  | { kind: "ok"; round: number; raiseRounds: number | null }
  | { kind: "confirm_next"; round: number }
  | { kind: "past"; said: number; suggest: number };

// 지금 회독을 아직 안 끝냈으면 지금 회독, 끝냈으면 다음 회독(확인이 필요하다)
function defaultRound(book: TargetBook): { round: number; next: boolean } {
  return book.current_unit < book.total_units
    ? { round: book.current_round, next: false }
    : { round: book.current_round + 1, next: true };
}

export function pickRound(
  book: TargetBook,
  draft: BookTargetDraft,
): RoundPick {
  const fallback = defaultRound(book);
  const said = draft.round;
  if (said === null) {
    return fallback.next ? { kind: "confirm_next", round: fallback.round } : {
      kind: "ok",
      round: fallback.round,
      raiseRounds: raise(book, fallback.round),
    };
  }
  // 이미 지난 회독이거나, 지금 회독이 끝나 있는데 그 회독을 말한 경우
  if (
    said < book.current_round || (said === book.current_round && fallback.next)
  ) {
    return { kind: "past", said, suggest: fallback.round };
  }
  return { kind: "ok", round: said, raiseRounds: raise(book, said) };
}

// 목표 회독 수보다 큰 회독이면 목표 회독을 그 값으로 올려야 한다
function raise(book: TargetBook, round: number): number | null {
  return round > book.target_rounds ? round : null;
}

export type DateProblem =
  | { kind: "past" }
  | { kind: "after_exam"; examDate: string }
  | { kind: "before_round"; round: number; date: string }
  | { kind: "after_round"; round: number; date: string };

// 목표일은 내일부터 받는다. 시험 당일 이후는 안 되고, 앞 회독 목표일보다 이르거나 뒤 회독 목표일보다 늦어도 안 된다
export function checkTargetDate(
  book: TargetBook,
  round: number,
  date: string,
  today: string,
  examDate: string | null,
): DateProblem | null {
  if (date <= today) return { kind: "past" };
  if (examDate !== null && date >= examDate) {
    return { kind: "after_exam", examDate };
  }
  const targets = book.round_targets;
  // 마지막으로 채운 앞 회독 목표일보다 이르면 안 된다
  for (let i = round - 2; i >= 0; i--) {
    const earlier = targets[i];
    if (!earlier) continue;
    if (date < earlier) {
      return { kind: "before_round", round: i + 1, date: earlier };
    }
    break;
  }
  // 처음 채운 뒤 회독 목표일보다 늦으면 안 된다. 이미 지난 목표일은 없는 것으로 본다
  // (계획도 지난 목표일은 오늘 기준으로 다시 잡는다)
  for (let i = round; i < targets.length; i++) {
    const later = targets[i];
    if (!later || later <= today) continue;
    if (date > later) return { kind: "after_round", round: i + 1, date: later };
    break;
  }
  return null;
}

// 그 회독 끝까지 남은 분량(회독을 이어 붙인 누적 기준)
export function remainingUnits(book: TargetBook, round: number): number {
  return Math.max(0, round * book.total_units - completedUnits(book));
}

// 내일부터 목표일까지(양 끝 포함) 날 수로 나눠 올림한 하루 분량
export function dailyAmount(
  book: TargetBook,
  round: number,
  date: string,
  today: string,
): number {
  const remaining = remainingUnits(book, round);
  if (remaining <= 0) return 0;
  return Math.ceil(remaining / Math.max(1, diffDays(today, date)));
}

export function isTight(book: TargetBook, amount: number): boolean {
  return amount > book.total_units / TIGHT_UNITS_DIVISOR;
}

export type AskReason =
  | { kind: "title" }
  | { kind: "amount"; candidates: TargetBook[] }
  | { kind: "date" }
  | { kind: "round_next"; book: TargetBook; round: number }
  | { kind: "round_current"; book: TargetBook; round: number }
  | { kind: "round_past"; said: number; suggest: number }
  | { kind: "date_problem"; problem: DateProblem };

function problemText(problem: DateProblem): string {
  switch (problem.kind) {
    case "past":
      return "목표일은 내일부터 정할 수 있어요.\n\n내일 이후 날짜로 알려 주세요.";
    case "after_exam":
      return `시험일(${
        monthDayLabel(problem.examDate)
      })에는 이미 시험을 봐요.\n\n시험 전날까지의 날짜로 알려 주세요.`;
    case "before_round":
      return `${problem.round}회독 목표일이 ${
        monthDayLabel(problem.date)
      }이라, 그보다 이른 날짜는 어려워요.\n\n그 뒤 날짜로 알려 주세요.`;
    case "after_round":
      return `${problem.round}회독 목표일이 ${
        monthDayLabel(problem.date)
      }이라, 그보다 늦은 날짜는 어려워요.\n\n그 앞 날짜로 알려 주세요.`;
  }
}

// 빠진 것 하나만 되묻는다
export function targetAskText(
  draft: BookTargetDraft,
  reason: AskReason,
): string {
  switch (reason.kind) {
    case "title":
      return "목표 완독일을 정할게요.\n\n어느 교재인가요? 교재 이름을 알려 주세요.";
    case "amount": {
      const lines = reason.candidates.map((b) =>
        `${SUBJECT_LABELS[b.subject]} 「${b.title}」 ${
          withUnit(b.unit, b.total_units)
        }`
      );
      return `같은 이름의 교재가 여러 개 있어요.\n${
        lines.join("\n")
      }\n\n어느 교재인가요? 총 분량으로 알려 주세요.`;
    }
    case "date": {
      const first = draft.title
        ? `「${draft.title}」 목표 완독일을 정할게요.`
        : "목표 완독일을 정할게요.";
      return `${first}\n\n언제까지 끝내고 싶나요? 예) 12월 31일`;
    }
    case "round_next":
      return `「${reason.book.title}」 ${
        reason.round - 1
      }회독은 이미 끝났으니 ${reason.round}회독 목표일로 볼게요.`;
    // 회독을 말하지 않고 지금 회독을 그대로 쓰는 경우. 왜 그 회독인지 진도로 밝힌다
    case "round_current": {
      const { book, round } = reason;
      const where = book.current_unit === 0
        ? `${round}회독은 아직 시작하지 않았어요`
        : `${round}회독은 ${
          rangeLabel(book.unit, book.current_unit, book.current_unit)
        }까지 하셨어요`;
      return `「${book.title}」 ${where}. ${round}회독 목표일로 볼게요.`;
    }
    case "round_past":
      return `${reason.said}회독은 이미 지났으니 ${reason.suggest}회독 목표일로 볼게요.`;
    case "date_problem":
      return problemText(reason.problem);
  }
}

// 그 회독에 이미 목표일이 있으면 무엇을 어떻게 바꾸는지 밝힐 거리. 조용히 덮어쓰지 않는다
export function roundTargetChange(
  book: TargetBook,
  round: number,
  date: string,
): { from: string; later: boolean } | null {
  const before = book.round_targets[round - 1] ?? null;
  if (before === null || before === date) return null;
  return { from: before, later: date > before };
}

export function targetConfirmText(
  book: TargetBook,
  round: number,
  date: string,
  amount: number,
  tight: boolean,
  raiseRounds: number | null,
): string {
  let text = `이렇게 정할까요?\n「${book.title}」 ${round}회독을 ${
    monthDayLabel(date)
  }까지 끝내고, 내일부터 하루 ${withUnit(book.unit, amount)}씩 해요.`;
  const change = roundTargetChange(book, round, date);
  if (change !== null) {
    text += `\n${round}회독 목표일을 ${monthDayLabel(change.from)}에서 ${
      monthDayLabel(date)
    }로 ${change.later ? "미뤄요" : "당겨요"}.`;
  }
  if (raiseRounds !== null) {
    text += `\n목표 회독을 ${raiseRounds}회독으로 올려요.`;
  }
  if (tight) {
    text += "\n\n하루 분량이 빡빡할 수 있어요. 그래도 이 날짜로 정할까요?";
  }
  return text;
}

export const TARGET_EDIT_TEXT =
  "어떤 걸 고칠까요? 예) 2회독이야, 12월 31일로 해줘";

export const TARGET_EXPIRED_TEXT =
  "이 확인은 끝났어요. 목표일을 정할 교재를 다시 말해 주세요.";

export function targetSavedText(
  book: TargetBook,
  round: number,
  date: string,
  tomorrow: { start_unit: number; end_unit: number } | null,
  skipped: "no_exam" | "exam_passed" | "failed" | null,
): string {
  // 이미 있던 목표일을 바꾼 경우, 채팅에 남는 문구에도 무엇에서 바꿨는지 적는다
  const change = roundTargetChange(book, round, date);
  const first = change === null
    ? `「${book.title}」 ${round}회독 목표일을 ${monthDayLabel(date)}로 정했어요.`
    : `「${book.title}」 ${round}회독 목표일을 ${
      monthDayLabel(change.from)
    }에서 ${monthDayLabel(date)}로 ${change.later ? "미뤘어요" : "당겼어요"}.`;
  switch (skipped) {
    case null: {
      const base = "시험 전날까지 분량을 다시 나눴어요.";
      const second = tomorrow
        ? `${base} 내일은 ${
          rangeLabel(book.unit, tomorrow.start_unit, tomorrow.end_unit)
        }예요.`
        : base;
      return `${first}\n\n${second}`;
    }
    case "no_exam":
      return `${first}\n\n시험일을 정하면 분량을 나눠 드려요. 메뉴의 '공부 설정 변경'에서 정할 수 있어요.`;
    case "exam_passed":
      return `${first}\n\n시험일이 이미 지나서 분량은 나누지 않았어요. 시험일을 바꾸면 나눠 드려요. 메뉴의 '공부 설정 변경'에서 바꿀 수 있어요.`;
    case "failed":
      return `${first}\n\n분량은 아직 다시 나누지 못했어요. 목표일을 한 번 더 말해 주시면 다시 나눠요.`;
  }
}

export type TargetReply =
  | { kind: "ask"; text: string; draft: BookTargetDraft }
  | {
    kind: "confirm";
    text: string;
    draft: BookTargetDraft;
    book: TargetBook;
    round: number;
    date: string;
    raiseRounds: number | null;
  }
  // 목록에 없는 교재. 말한 회독·목표일을 들고 교재 추가로 넘긴다
  | {
    kind: "to_book_add";
    text: string;
    target: { round: number | null; date: string };
  };

function ask(draft: BookTargetDraft, reason: AskReason): TargetReply {
  return { kind: "ask", text: targetAskText(draft, reason), draft };
}

// 목록에 없는 새 교재의 목표일. 앞뒤 회독 목표일은 없으니 내일 이상·시험 전날 이하만 본다
function planNewBook(
  draft: BookTargetDraft,
  title: string,
  today: string,
  examDate: string | null,
): TargetReply {
  const date = draft.date;
  if (date === null) return ask(draft, { kind: "date" });
  const problem: DateProblem | null = date <= today
    ? { kind: "past" }
    : examDate !== null && date >= examDate
    ? { kind: "after_exam", examDate }
    : null;
  if (problem) {
    return ask({ ...draft, date: null }, { kind: "date_problem", problem });
  }
  return {
    kind: "to_book_add",
    text: `「${title}」 교재는 아직 없어요.\n새 교재로 추가하면서 ${
      monthDayLabel(date)
    } 목표일도 함께 정해 둘게요.\n\n과목, 교재 이름, 단위와 총 분량을 알려 주세요. 예) 보건행정 기본서 20회분`,
    target: { round: draft.round, date },
  };
}

// 초안으로 다음에 할 말을 정한다: 교재 찾기 → (없으면 교재 추가로) → 회독 → 날짜 → 확인.
// 한 번에 빠진 것 하나만 묻고, 정해진 값은 초안에 박아 다음 말이 이어지게 한다
export function planTargetReply(
  books: TargetBook[],
  draft: BookTargetDraft,
  today: string,
  examDate: string | null,
): TargetReply {
  const match = matchBook(draft, books);
  switch (match.kind) {
    case "no_title":
      return ask(draft, { kind: "title" });
    case "ambiguous":
      return ask(draft, { kind: "amount", candidates: match.candidates });
    case "unknown":
      return planNewBook(
        draft,
        normalizeTitle(draft.title) ?? "",
        today,
        examDate,
      );
  }

  const { book } = match;
  const known: BookTargetDraft = { ...draft, book_id: book.id };
  const pick = pickRound(book, known);
  // 지금 회독이 끝났거나 지난 회독을 말했으면 되묻지 않고 제안한 회독으로 이어 가되, 왜 그 회독인지를 먼저 말한다.
  // 자유 글 "응/아니"는 분석이 target 없이 돌려줘 긍정과 부정을 가를 수 없으므로, 답은 확인 칩 한 곳에서만 받는다
  const round = pick.kind === "past" ? pick.suggest : pick.round;
  const raiseRounds = pick.kind === "ok"
    ? pick.raiseRounds
    : raise(book, round);
  // 회독을 말하지 않았으면 왜 그 회독인지 늘 밝힌다. 1회독만 보는 교재는 회독을 따질 일이 없어 넣지 않는다
  const notice = pick.kind === "confirm_next"
    ? targetAskText(known, { kind: "round_next", book, round })
    : pick.kind === "past"
    ? targetAskText(known, {
      kind: "round_past",
      said: pick.said,
      suggest: pick.suggest,
    })
    : known.round === null && book.target_rounds >= 2
    ? targetAskText(known, { kind: "round_current", book, round })
    : null;
  const withNotice = (text: string): string =>
    notice === null ? text : `${notice}\n\n${text}`;

  const date = known.date;
  if (date === null) {
    // 문구에는 말한 이름이 아니라 교재의 제목을 쓴다(초안의 제목은 말한 그대로 둔다)
    return {
      kind: "ask",
      text: withNotice(
        targetAskText({ ...known, title: book.title }, { kind: "date" }),
      ),
      draft: known,
    };
  }
  const problem = checkTargetDate(book, round, date, today, examDate);
  if (problem) {
    return {
      kind: "ask",
      text: withNotice(targetAskText(known, { kind: "date_problem", problem })),
      draft: { ...known, date: null },
    };
  }
  const amount = dailyAmount(book, round, date, today);
  return {
    kind: "confirm",
    text: withNotice(
      targetConfirmText(
        book,
        round,
        date,
        amount,
        isTight(book, amount),
        raiseRounds,
      ),
    ),
    draft: { ...known, round },
    book,
    round,
    date,
    raiseRounds,
  };
}

export type ConfirmedTarget =
  | {
    kind: "save";
    book: TargetBook;
    round: number;
    date: string;
    raiseRounds: number | null;
  }
  // 저장하지 않고 이 답으로 다시 묻는다(ask·to_book_add, 또는 값이 달라진 새 confirm)
  | { kind: "again"; reply: TargetReply };

// 확인 칩 "응"을 받았을 때. 교재를 다시 읽은 현재 상태로 같은 판단을 한 번 더 하고,
// 사용자가 본 확인 시점 초안(draft)의 회독·날짜와 같을 때만 저장한다.
// 그 사이 회독이 끝나는 등으로 판단이 달라졌다면 사용자가 확인한 값이 아니므로 저장하지 않고 새 확인 문구로 다시 묻는다.
// 확인 칩의 초안에는 회독이 박혀 있어(planTargetReply의 confirm draft) 보통 null이 아니다.
// round가 null인 초안은 회독을 확인받은 적이 없으니 회독은 비교하지 않고 날짜만 본다
export function confirmTarget(
  books: TargetBook[],
  draft: BookTargetDraft,
  today: string,
  examDate: string | null,
): ConfirmedTarget {
  const reply = planTargetReply(books, draft, today, examDate);
  if (reply.kind !== "confirm") return { kind: "again", reply };
  const roundChanged = draft.round !== null && reply.round !== draft.round;
  if (roundChanged || reply.date !== draft.date) {
    return { kind: "again", reply };
  }
  const { book, round, date, raiseRounds } = reply;
  return { kind: "save", book, round, date, raiseRounds };
}

// round_targets를 round 칸까지 null로 늘리고 그 칸에 날짜를 넣은 새 배열
export function nextRoundTargets(
  book: TargetBook,
  round: number,
  date: string,
): (string | null)[] {
  const next = [...book.round_targets];
  while (next.length < round) next.push(null);
  next[round - 1] = date;
  return next;
}
