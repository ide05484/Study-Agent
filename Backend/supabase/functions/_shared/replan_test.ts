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
        return { data: single ? rows[0] : rows, error: null };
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

  // D-8 조회와 오늘 끝낸 분량 조회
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

  await replan(sb, "user-a", "service");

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

  const result = await replan(sb, "user-a", "service");

  assertEquals(result.skipped, "exam_passed");
  assertEquals(rpcs.length, 1);
  assertEquals(rpcs[0].name, "replace_daily_tasks_for_user");
  assertEquals(rpcs[0].args.p_user_id, "user-a");
  assertEquals(rpcs[0].args.p_tasks, []);
  assertEquals(queries.some((q) => q.table === "books"), false);
});
