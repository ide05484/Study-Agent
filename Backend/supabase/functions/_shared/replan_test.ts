import { assert, assertEquals } from "jsr:@std/assert";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, studyDayKey } from "./date.ts";
import { type PlannedTask, replan } from "./replan.ts";

const TIMEZONE = "Asia/Seoul";

interface Filter {
  column: string;
  value: unknown;
}

interface QueryCall {
  table: string;
  filters: Filter[]; // eq·in 조건을 부른 순서대로
}

interface RpcCall {
  name: string;
  args: Record<string, unknown>;
}

interface FakeData {
  profile: { exam_date: string | null; timezone: string };
  books: unknown[];
  dailyTasks: unknown[];
}

// from(table) 체인(select·eq·in·single, await 가능)과 rpc를 흉내 내고 호출을 기록하는 가짜 클라이언트
function createFake(data: FakeData) {
  const queries: QueryCall[] = [];
  const rpcs: RpcCall[] = [];

  const client = {
    from(table: string) {
      const call: QueryCall = { table, filters: [] };
      queries.push(call);
      let single = false;
      const result = () => {
        if (table === "profiles") return { data: data.profile, error: null };
        const rows = table === "books" ? data.books : data.dailyTasks;
        // 행이 가진 컬럼의 조건만 적용한다(user_id처럼 행에 없는 컬럼은 건너뛴다)
        const matched = rows.filter((row) =>
          call.filters.every((f) => {
            const record = row as Record<string, unknown>;
            if (!(f.column in record)) return true;
            return Array.isArray(f.value)
              ? f.value.includes(record[f.column])
              : record[f.column] === f.value;
          })
        );
        return { data: single ? matched[0] : matched, error: null };
      };
      const builder = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          call.filters.push({ column, value });
          return builder;
        },
        in: (column: string, value: unknown) => {
          call.filters.push({ column, value });
          return builder;
        },
        single: () => {
          single = true;
          return builder;
        },
        // await builder 하면 결과를 돌려준다
        then: (
          resolve: (value: unknown) => unknown,
          reject?: (reason: unknown) => unknown,
        ) => Promise.resolve(result()).then(resolve, reject),
      };
      return builder;
    },
    rpc(name: string, args: Record<string, unknown>) {
      rpcs.push({ name, args });
      return Promise.resolve({ data: null, error: null });
    },
  };

  return { sb: client as unknown as SupabaseClient, queries, rpcs };
}

function fakeBook() {
  return {
    id: "book-1",
    total_units: 100,
    current_unit: 0,
    current_round: 1,
    target_rounds: 1,
    daily_amount: 10,
    round_targets: [null],
  };
}

function today(): string {
  return studyDayKey(new Date(), TIMEZONE);
}

// 교재에서 나눈 계획이 rpc의 p_tasks로 이어졌는지 본다
function assertPlannedFromBook(rpc: RpcCall) {
  const tasks = rpc.args.p_tasks as PlannedTask[];
  assert(tasks.length >= 1);
  for (const task of tasks) assertEquals(task.book_id, fakeBook().id);
}

Deno.test("replan: 모든 조회를 사용자로 거른다", async () => {
  // 시험이 3일 뒤라 마지막 주 상한(D-8 조회)까지 일어난다
  const { sb, queries } = createFake({
    profile: { exam_date: addDays(today(), 3), timezone: TIMEZONE },
    books: [fakeBook()],
    dailyTasks: [],
  });

  await replan(sb, "user-a");

  const profiles = queries.filter((q) => q.table === "profiles");
  assertEquals(profiles.length, 1);
  assert(
    profiles[0].filters.some((f) => f.column === "id" && f.value === "user-a"),
  );

  const books = queries.filter((q) => q.table === "books");
  assertEquals(books.length, 1);
  assert(
    books[0].filters.some((f) =>
      f.column === "user_id" && f.value === "user-a"
    ),
  );

  // D-8 조회와 오늘 줄 조회
  const dailyTasks = queries.filter((q) => q.table === "daily_tasks");
  assertEquals(dailyTasks.length, 2);
  for (const call of dailyTasks) {
    assert(
      call.filters.some((f) => f.column === "user_id" && f.value === "user-a"),
    );
  }
});

Deno.test("replan: service는 사용자 지정 함수로 교체한다", async () => {
  const { sb, rpcs } = createFake({
    profile: { exam_date: addDays(today(), 3), timezone: TIMEZONE },
    books: [fakeBook()],
    dailyTasks: [],
  });

  await replan(sb, "user-a", { writer: "service" });

  assertEquals(rpcs.length, 1);
  assertEquals(rpcs[0].name, "replace_daily_tasks_for_user");
  assertEquals(rpcs[0].args.p_user_id, "user-a");
  assertEquals(rpcs[0].args.p_from, today());
  assertPlannedFromBook(rpcs[0]);
});

Deno.test("replan: own은 기존 함수로 교체한다", async () => {
  const { sb, rpcs } = createFake({
    profile: { exam_date: addDays(today(), 3), timezone: TIMEZONE },
    books: [fakeBook()],
    dailyTasks: [],
  });

  await replan(sb, "user-a");

  assertEquals(rpcs.length, 1);
  assertEquals(rpcs[0].name, "replace_daily_tasks");
  assertEquals("p_user_id" in rpcs[0].args, false);
  assertEquals(rpcs[0].args.p_from, today());
  assertPlannedFromBook(rpcs[0]);
});

Deno.test("replan: 시험일이 없으면 빈 계획으로 교체하고 끝낸다", async () => {
  const { sb, queries, rpcs } = createFake({
    profile: { exam_date: null, timezone: TIMEZONE },
    books: [fakeBook()],
    dailyTasks: [],
  });

  const result = await replan(sb, "user-a");

  assertEquals(result.skipped, "no_exam_date");
  assertEquals(rpcs.length, 1);
  assertEquals(rpcs[0].args.p_tasks, []);
  assertEquals(queries.some((q) => q.table === "books"), false);
});

Deno.test("replan: 시험일이 지났으면 service도 빈 계획으로 교체한다", async () => {
  const { sb, queries, rpcs } = createFake({
    profile: { exam_date: addDays(today(), -1), timezone: TIMEZONE },
    books: [fakeBook()],
    dailyTasks: [],
  });

  const result = await replan(sb, "user-a", { writer: "service" });

  assertEquals(result.skipped, "exam_passed");
  assertEquals(rpcs.length, 1);
  assertEquals(rpcs[0].name, "replace_daily_tasks_for_user");
  assertEquals(rpcs[0].args.p_user_id, "user-a");
  assertEquals(rpcs[0].args.p_tasks, []);
  assertEquals(queries.some((q) => q.table === "books"), false);
});

// 오늘 줄 한 개를 가진 계획 입력. 시험은 30일 뒤라 마지막 주 상한 조회는 일어나지 않는다
function withToday(
  rows: {
    book_id?: string;
    round?: number;
    start: number;
    end: number;
    status: string;
  }[],
  book: Record<string, unknown> = {},
) {
  return createFake({
    profile: { exam_date: addDays(today(), 30), timezone: TIMEZONE },
    books: [{ ...fakeBook(), ...book }],
    dailyTasks: rows.map((row) => ({
      book_id: row.book_id ?? "book-1",
      task_date: today(),
      round: row.round ?? 1,
      start_unit: row.start,
      end_unit: row.end,
      status: row.status,
    })),
  });
}

function plannedTasks(rpc: RpcCall): PlannedTask[] {
  return rpc.args.p_tasks as PlannedTask[];
}

Deno.test("replan: fromTomorrowBookIds 교재의 오늘 미진행 줄은 그대로 다시 넣는다", async () => {
  const { sb, rpcs } = withToday([{ start: 1, end: 5, status: "pending" }]);

  await replan(sb, "user-a", { fromTomorrowBookIds: ["book-1"] });

  const todayTasks = plannedTasks(rpcs[0]).filter((task) =>
    task.task_date === today()
  );
  assertEquals(todayTasks, [
    {
      book_id: "book-1",
      task_date: today(),
      round: 1,
      start_unit: 1,
      end_unit: 5,
    },
  ]);
});

Deno.test("replan: 내일 줄은 오늘 줄의 끝 다음 단위에서 시작한다", async () => {
  const { sb, rpcs } = withToday([{ start: 1, end: 5, status: "pending" }]);

  await replan(sb, "user-a", { fromTomorrowBookIds: ["book-1"] });

  const tasks = plannedTasks(rpcs[0]);
  const later = tasks.filter((task) => task.task_date > today());
  assert(later.length >= 1);
  assertEquals(later[0].task_date, addDays(today(), 1));
  assertEquals(later[0].start_unit, 6);
  // 어떤 단위도 두 번 나오지 않는다(진도 0이어도 1–5가 내일 줄에 다시 없다)
  const covered = tasks.flatMap((task) =>
    Array.from(
      { length: task.end_unit - task.start_unit + 1 },
      (_, i) => `${task.round}:${task.start_unit + i}`,
    )
  );
  assertEquals(new Set(covered).size, covered.length);
  // 오늘 줄과 이어서 교재 끝까지 빠짐없이 나눈다
  assertEquals(covered.length, 100);
});

Deno.test("replan: 오늘 줄이 회독 끝이면 내일은 다음 회독 첫 단위에서 시작한다", async () => {
  const { sb, rpcs } = withToday(
    [{ start: 91, end: 100, status: "pending" }],
    { current_unit: 90, target_rounds: 2 },
  );

  await replan(sb, "user-a", { fromTomorrowBookIds: ["book-1"] });

  const later = plannedTasks(rpcs[0]).filter((task) =>
    task.task_date > today()
  );
  assertEquals(later[0].round, 2);
  assertEquals(later[0].start_unit, 1);
});

Deno.test("replan: 오늘 줄이 없는 교재는 내일부터만 나눈다", async () => {
  const { sb, rpcs } = withToday([]);

  await replan(sb, "user-a", { fromTomorrowBookIds: ["book-1"] });

  const tasks = plannedTasks(rpcs[0]);
  assert(tasks.length >= 1);
  assertEquals(tasks.some((task) => task.task_date === today()), false);
  assertEquals(tasks[0].start_unit, 1);
});

Deno.test("replan: 오늘 줄이 done·partial이면 지금처럼 내일부터만 나눈다", async () => {
  // 오늘 1–5를 끝냈고(진도 5), 같은 교재에 오늘 미진행 6–8이 남아 있다
  const { sb, rpcs } = withToday(
    [
      { start: 1, end: 5, status: "done" },
      { start: 6, end: 8, status: "pending" },
    ],
    { current_unit: 5 },
  );

  await replan(sb, "user-a", { fromTomorrowBookIds: ["book-1"] });

  const tasks = plannedTasks(rpcs[0]);
  assertEquals(tasks.some((task) => task.task_date === today()), false);
  assertEquals(tasks[0].task_date, addDays(today(), 1));
  assertEquals(tasks[0].start_unit, 6);
});

Deno.test("replan: fromTomorrowBookIds에 없는 교재는 오늘부터 그대로 나눈다", async () => {
  // book-2는 목록에 없다. 오늘 미진행 줄이 있어도 그대로 두지 않고 진도 기준으로 오늘부터 나눈다
  const { sb, rpcs } = createFake({
    profile: { exam_date: addDays(today(), 30), timezone: TIMEZONE },
    books: [fakeBook(), { ...fakeBook(), id: "book-2", current_unit: 20 }],
    dailyTasks: [
      {
        book_id: "book-1",
        task_date: today(),
        round: 1,
        start_unit: 1,
        end_unit: 5,
        status: "pending",
      },
      {
        book_id: "book-2",
        task_date: today(),
        round: 1,
        start_unit: 3,
        end_unit: 7,
        status: "pending",
      },
    ],
  });

  await replan(sb, "user-a", { fromTomorrowBookIds: ["book-1"] });

  const second = plannedTasks(rpcs[0]).filter((task) =>
    task.book_id === "book-2"
  );
  assertEquals(second[0].task_date, today());
  assertEquals(second[0].start_unit, 21);
});

Deno.test("replan: 옵션이 없으면 오늘 미진행 줄을 그대로 넣지 않는다", async () => {
  const { sb, rpcs } = withToday([{ start: 1, end: 5, status: "pending" }]);

  await replan(sb, "user-a");

  const first = plannedTasks(rpcs[0])[0];
  assertEquals(first.task_date, today());
  assertEquals(first.start_unit, 1);
  // 진도 0 기준으로 한 번만 나눈다(1–5가 따로 더해지지 않는다)
  const covered = plannedTasks(rpcs[0]).reduce(
    (sum, task) => sum + task.end_unit - task.start_unit + 1,
    0,
  );
  assertEquals(covered, 100);
});
