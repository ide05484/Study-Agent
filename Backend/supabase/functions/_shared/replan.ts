// 계획 재분배 공용 모듈. plan-generator(프론트 호출), chat(채팅으로 교재 추가), 새벽 배치(서비스 권한)가 함께 쓴다.
// 오늘부터의 미진행(pending) daily_tasks를 지우고, 교재별 남은 분량(목표 회독까지)을 시험 전날까지 날짜별로 다시 나눈다.
// 지우기·넣기는 DB 함수 replace_daily_tasks(writer가 service면 replace_daily_tasks_for_user)가 한 트랜잭션으로 하고,
// 사용자별 잠금으로 겹친 호출을 순서대로 처리한다.
// 나누는 규칙은 plan.ts의 planBook을 따른다(회독별 목표일, 하루 최소 분량, 마지막 주 상한).
// 이미 진행한 계획(done/partial)은 그대로 두고, 지난 날짜의 미진행 계획은 skipped(못 해서 뒤로 넘김)로 바꾼다.
// 오늘 이미 분량을 끝낸(done/partial) 교재는 내일부터 나눈다(planBookFromTomorrow). 오늘 분량이 또 생기지 않게 한다.
// options.fromTomorrowBookIds에 든 교재(채팅으로 회독 목표일만 바꾼 교재)도 내일부터 나눈다. 그런데 오늘 줄을 끝낸 게
// 아니라서, DB 함수가 오늘의 미진행 줄을 지우면 오늘 분량이 사라지고, 지우지 않고 내일을 원래 진도에서 시작하면
// 같은 범위가 두 번 나온다. 그래서 그 교재의 오늘 미진행 줄은 그대로 다시 넣고, 내일 분배는 그 줄의 끝 위치를
// 진도(current_round·current_unit)로 삼아 시작한다. 오늘 줄이 done·partial이면 위의 규칙대로 내일부터만 나눈다.
// 단, 오늘 미진행 줄이 진도에서 끊김 없이 이어질 때만 보존한다(첫 줄이 진도 다음 단위에서 시작하고 줄 사이에 빈 칸이 없음).
// 며칠 전 계획이 남아 줄이 진도와 떨어져 있으면 사이 분량이 어디에도 안 나뉘므로, 보존을 포기하고 오늘부터 나눈다.
// "분량을 잃지 않는다"가 "오늘 분량을 건드리지 않는다"보다 앞선다.
// 보존한 줄에는 마지막 주 하루 상한을 다시 적용하지 않는다(시험 8일 이상 전에 만든 줄이라 상한을 넘길 수 있다).
// 오류는 Error를 던진다.
// 모든 조회는 userId로 직접 거른다. 로그인 사용자 클라이언트는 RLS도 걸리지만, 새벽 배치(서비스 권한)는 RLS가 없어
// 여기 필터가 한 사용자의 데이터만 읽게 하는 유일한 경계다. 조회를 추가할 때 사용자 조건을 빠뜨리지 않는다.

import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, diffDays, studyDayKey } from "./date.ts";
import {
  completedUnits,
  LAST_WEEK_DAYS,
  type PlanBook,
  planBook,
  planBookFromTomorrow,
} from "./plan.ts";

export interface PlannedTask {
  book_id: string;
  task_date: string; // YYYY-MM-DD
  round: number;
  start_unit: number;
  end_unit: number;
}

export interface ReplanResult {
  generated: number;
  days: number;
  skipped?: "no_exam_date" | "exam_passed";
  tasks: PlannedTask[]; // 새로 나눈 줄. skipped이면 빈 배열
}

interface BookRow extends PlanBook {
  round_targets: (string | null)[]; // 회독별 목표일, null은 목표일 없음
}

interface D8Row {
  book_id: string;
  start_unit: number;
  end_unit: number;
}

interface TodayRow extends D8Row {
  round: number;
  status: string;
}

// 계획을 교체하는 DB 함수를 고른다. own은 로그인 사용자(auth.uid()), service는 사용자 id를 받는 service_role 전용 함수
export type ReplanWriter = "own" | "service";

export interface ReplanOptions {
  writer?: ReplanWriter; // 기본 own
  // 오늘 미진행 줄은 그대로 두고 내일부터 나눌 교재 id (회독 목표일만 바뀐 교재)
  fromTomorrowBookIds?: readonly string[];
}

export async function replan(
  sb: SupabaseClient,
  userId: string,
  options: ReplanOptions = {},
): Promise<ReplanResult> {
  const writer = options.writer ?? "own";
  const { data: profile, error: profileError } = await sb
    .from("profiles")
    .select("exam_date, timezone")
    .eq("id", userId)
    .single();
  if (profileError) throw new Error(profileError.message);

  // 공부 날짜 기준(새벽 2시 전이면 전날). 그 전에 고쳐도 전날 분량을 지난 날로 보지 않는다
  const today = studyDayKey(new Date(), profile.timezone);

  // 시험일이 없거나 지났으면 오늘부터의 미진행 계획만 지운다(빈 배열로 교체)
  if (!profile.exam_date) {
    await replaceTasks(sb, userId, writer, today, []);
    return { generated: 0, days: 0, skipped: "no_exam_date", tasks: [] };
  }
  // 시험 당일은 비우고 전날까지 공부한다
  const days = diffDays(today, profile.exam_date);
  if (days <= 0) {
    await replaceTasks(sb, userId, writer, today, []);
    return { generated: 0, days: 0, skipped: "exam_passed", tasks: [] };
  }

  // 교재는 잠금 밖에서 읽는다. 두 탭에서 거의 동시에 부르면 먼저 읽은 쪽이 나중에 교체해 낡은 계획이 남을 수 있지만
  // (같은 줄이 두 번 생기지는 않는다), 다음 저장 때 다시 나눠져 맞춰진다. 한 화면 안의 교재 변경은 useBooks가 순서대로 부른다
  // 오늘 끝낸 교재의 오늘 줄은 교체하는 DB 함수(replace_daily_tasks, service는 _for_user)가 잠금 안에서 한 번 더 거른다

  const { data: books, error: booksError } = await sb
    .from("books")
    .select(
      "id, total_units, current_unit, current_round, target_rounds, daily_amount, round_targets",
    )
    .eq("user_id", userId);
  if (booksError) throw new Error(booksError.message);

  // 마지막 주(D-7 이후)에는 교재별 D-8 분량을 하루 상한으로 넘긴다. D-8은 지난 날이라 계획이 지워지지 않고 남아 있다
  const caps = new Map<string, number>();
  if (days <= LAST_WEEK_DAYS) {
    const { data: d8, error: d8Error } = await sb
      .from("daily_tasks")
      .select("book_id, start_unit, end_unit")
      .eq("user_id", userId)
      .eq("task_date", addDays(profile.exam_date, -(LAST_WEEK_DAYS + 1)));
    if (d8Error) throw new Error(d8Error.message);
    for (const row of d8 as D8Row[]) {
      const amount = row.end_unit - row.start_unit + 1;
      caps.set(row.book_id, (caps.get(row.book_id) ?? 0) + amount);
    }
  }

  // 오늘 줄. done·partial이 있는 교재는 내일부터 나누고, 미진행(pending) 줄은 fromTomorrowBookIds 교재에서만 쓴다
  const { data: todayData, error: todayError } = await sb
    .from("daily_tasks")
    .select("book_id, round, start_unit, end_unit, status")
    .eq("user_id", userId)
    .eq("task_date", today);
  if (todayError) throw new Error(todayError.message);
  const todayRows = todayData as TodayRow[];
  const doneBookIds = new Set(
    todayRows
      .filter((row) => row.status === "done" || row.status === "partial")
      .map((row) => row.book_id),
  );
  const fromTomorrowIds = new Set(options.fromTomorrowBookIds ?? []);

  const tasks: PlannedTask[] = (books as BookRow[]).flatMap((book) => {
    const planOptions = {
      days,
      targetDays: book.round_targets.map((date) =>
        date ? diffDays(today, date) : null
      ),
      lastWeekCap: caps.get(book.id) ?? null,
    };
    const toPlanned = (
      task: {
        round: number;
        start_unit: number;
        end_unit: number;
        day: number;
      },
    ) => ({
      book_id: book.id,
      task_date: addDays(today, task.day),
      round: task.round,
      start_unit: task.start_unit,
      end_unit: task.end_unit,
    });

    if (doneBookIds.has(book.id)) {
      return planBookFromTomorrow(book, planOptions).map(toPlanned);
    }
    if (!fromTomorrowIds.has(book.id)) {
      return planBook(book, planOptions).map(toPlanned);
    }
    // 오늘 미진행 줄은 그대로 두고, 내일은 그 줄의 끝 다음 단위부터 나눈다
    const kept = todayRows.filter(
      (row) => row.book_id === book.id && row.status === "pending",
    );
    const keptEnd = contiguousEnd(book, kept);
    if (keptEnd === null) {
      return planBook(book, planOptions).map(toPlanned);
    }
    const advanced: PlanBook = {
      ...book,
      current_round: Math.floor(keptEnd / book.total_units) + 1,
      current_unit: keptEnd % book.total_units,
    };
    return [
      ...kept.map((row) => toPlanned({ ...row, day: 0 })),
      ...planBookFromTomorrow(advanced, planOptions).map(toPlanned),
    ];
  });

  const inserted = await replaceTasks(sb, userId, writer, today, tasks);

  // 도중에 지워진 교재의 줄은 DB가 넣지 않으므로, 실제로 넣은 줄 수를 돌려준다
  return { generated: inserted, days, tasks };
}

// 오늘 줄들이 교재 진도 다음 단위에서 시작해 끊김 없이 이어지면 마지막 줄의 끝 위치(누적 단위)를 돌려준다.
// 줄이 없으면 진도 위치를 돌려주고, 끊기거나 진도와 떨어져 있으면 null이다
function contiguousEnd(
  book: BookRow,
  rows: readonly TodayRow[],
): number | null {
  const position = (round: number, unit: number) =>
    (round - 1) * book.total_units + unit;
  const sorted = rows
    .map((row) => ({
      start: position(row.round, row.start_unit),
      end: position(row.round, row.end_unit),
    }))
    .sort((a, b) => a.start - b.start);
  let end = completedUnits(book);
  for (const row of sorted) {
    if (row.start !== end + 1) return null;
    end = row.end;
  }
  return end;
}

// 지우기와 넣기를 DB 함수(own: replace_daily_tasks, service: replace_daily_tasks_for_user) 한 번
// (한 트랜잭션, 사용자별 잠금)으로 한다. 성공하면 DB가 넣은 줄 수, 실패하면 Error
async function replaceTasks(
  sb: SupabaseClient,
  userId: string,
  writer: ReplanWriter,
  from: string,
  tasks: PlannedTask[],
): Promise<number> {
  const { data, error } = writer === "service"
    ? await sb.rpc("replace_daily_tasks_for_user", {
      p_user_id: userId,
      p_from: from,
      p_tasks: tasks,
    })
    : await sb.rpc("replace_daily_tasks", { p_from: from, p_tasks: tasks });
  if (error) throw new Error(error.message);
  return typeof data === "number" ? data : tasks.length;
}
