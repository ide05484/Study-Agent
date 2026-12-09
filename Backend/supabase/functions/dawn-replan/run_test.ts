import { assertEquals } from "jsr:@std/assert";
import { studyDayKey } from "../_shared/date.ts";
import { type ReplanCandidate, runDawnReplan } from "./run.ts";

// 서울 현지 2026-12-02 03:10
const NOW = new Date("2026-12-02T03:10:00+09:00");

function candidate(
  id: string,
  overrides: Partial<ReplanCandidate> = {},
): ReplanCandidate {
  return {
    id,
    timezone: "Asia/Seoul",
    last_replanned_on: null,
    ...overrides,
  };
}

// 호출을 순서대로 기록하는 deps. failReplan·failMark에 든 id는 던진다
function createDeps(
  options: { failReplan?: string[]; failMark?: string[] } = {},
) {
  const events: string[] = [];
  const marks: { userId: string; studyDay: string }[] = [];
  const errors: unknown[] = [];
  let running = 0;
  let maxRunning = 0;
  const deps = {
    async replanUser(userId: string) {
      running++;
      maxRunning = Math.max(maxRunning, running);
      events.push(`replan:${userId}`);
      await Promise.resolve();
      running--;
      if (options.failReplan?.includes(userId)) throw new Error("replan 실패");
    },
    async markDone(userId: string, studyDay: string) {
      events.push(`mark:${userId}`);
      marks.push({ userId, studyDay });
      await Promise.resolve();
      if (options.failMark?.includes(userId)) throw new Error("mark 실패");
    },
    onError(error: unknown) {
      errors.push(error);
    },
  };
  return { deps, events, marks, errors, maxRunning: () => maxRunning };
}

Deno.test("때가 된 사용자만 한 명씩 차례로 다시 나눈다", async () => {
  const { deps, events, maxRunning } = createDeps();
  const summary = await runDawnReplan(
    [
      candidate("a"),
      candidate("late", { last_replanned_on: "2026-12-02" }),
      candidate("b", { last_replanned_on: "2026-12-01" }),
      // 뉴욕은 현지 13:10이라 때가 아니다
      candidate("ny", { timezone: "America/New_York" }),
    ],
    NOW,
    deps,
  );
  assertEquals(events, ["replan:a", "mark:a", "replan:b", "mark:b"]);
  assertEquals(maxRunning(), 1);
  assertEquals(summary, { due: 2, ok: 2, failed: 0 });
});

Deno.test("한 명이 실패해도 나머지는 계속하고 실패한 사용자는 갱신하지 않는다", async () => {
  const { deps, events, marks, errors } = createDeps({ failReplan: ["b"] });
  const summary = await runDawnReplan(
    [candidate("a"), candidate("b"), candidate("c")],
    NOW,
    deps,
  );
  assertEquals(summary, { due: 3, ok: 2, failed: 1 });
  assertEquals(marks.map((m) => m.userId), ["a", "c"]);
  assertEquals(events, [
    "replan:a",
    "mark:a",
    "replan:b",
    "replan:c",
    "mark:c",
  ]);
  assertEquals(errors.length, 1);
});

Deno.test("markDone이 던지면 그 사용자는 실패로 센다", async () => {
  const { deps, errors } = createDeps({ failMark: ["a"] });
  const summary = await runDawnReplan(
    [candidate("a"), candidate("b")],
    NOW,
    deps,
  );
  assertEquals(summary, { due: 2, ok: 1, failed: 1 });
  assertEquals(errors.length, 1);
});

Deno.test("markDone의 날짜는 그 사용자 시간대의 공부 날짜다", async () => {
  // 인도 현지 2026-12-02 03:10 (서울로는 06:40이라 서울 기준이면 때가 아니다)
  const now = new Date("2026-12-01T21:40:00Z");
  const { deps, marks } = createDeps();
  await runDawnReplan(
    [candidate("kolkata", { timezone: "Asia/Kolkata" })],
    now,
    deps,
  );
  assertEquals(marks, [
    { userId: "kolkata", studyDay: studyDayKey(now, "Asia/Kolkata") },
  ]);
  assertEquals(marks[0].studyDay, "2026-12-02");
});

Deno.test("때가 된 사용자가 없으면 아무것도 부르지 않는다", async () => {
  const { deps, events } = createDeps();
  const summary = await runDawnReplan(
    [candidate("a", { last_replanned_on: "2026-12-02" })],
    NOW,
    deps,
  );
  assertEquals(summary, { due: 0, ok: 0, failed: 0 });
  assertEquals(events, []);
});
