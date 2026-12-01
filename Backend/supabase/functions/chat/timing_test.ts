import { assertEquals } from "jsr:@std/assert";
import { createTimer } from "./timing.ts";

// 값을 차례로 돌려주는 가짜 시계. 다 쓰면 마지막 값을 계속 돌려준다
function fakeClock(times: number[]): () => number {
  let i = 0;
  return () => times[Math.min(i++, times.length - 1)];
}

Deno.test("단계마다 직전 mark부터의 경과 ms를 재고 total은 report 시각까지다", () => {
  const timer = createTimer(fakeClock([0, 120, 150, 400]));
  timer.mark("load");
  timer.mark("analyze");
  timer.mark("save");
  const report = timer.report("reply");
  assertEquals(report.stages, { load: 120, analyze: 30, save: 250 });
  assertEquals(report.total, 400);
  assertEquals(report.path, "reply");
});

Deno.test("같은 단계를 여러 번 mark하면 합계를 낸다", () => {
  const timer = createTimer(fakeClock([0, 100, 130, 200]));
  timer.mark("load");
  timer.mark("insert");
  timer.mark("load");
  assertEquals(timer.report("chip").stages, { load: 170, insert: 30 });
});

Deno.test("report의 키는 call·path·total·stages뿐이다", () => {
  const timer = createTimer(fakeClock([0, 10, 20]));
  timer.mark("load");
  const report = timer.report("fixed");
  assertEquals(Object.keys(report).sort(), [
    "call",
    "path",
    "stages",
    "total",
  ]);
  assertEquals(report.call, "timing");
  // 값은 모두 숫자라 문자열 원문이 들어갈 자리가 없다
  for (const ms of Object.values(report.stages)) {
    assertEquals(typeof ms, "number");
  }
  // 로그 문자열도 같은 모양이다
  assertEquals(
    JSON.parse(JSON.stringify(report)),
    { call: "timing", path: "fixed", total: 20, stages: { load: 10 } },
  );
});

Deno.test("단계를 하나도 mark하지 않아도 stages는 빈 객체다", () => {
  const timer = createTimer(fakeClock([0, 50]));
  assertEquals(timer.report("failed"), {
    call: "timing",
    path: "failed",
    total: 50,
    stages: {},
  });
});

Deno.test("실패로 중간에 끊긴 단계도 그때까지의 시간이 그 단계에 들어간다", () => {
  const timer = createTimer(fakeClock([0, 30000, 30040]));
  timer.mark("analyze");
  const report = timer.report("failed");
  assertEquals(report.stages, { analyze: 30000 });
  assertEquals(report.total, 30040);
});

Deno.test("ms는 정수로 반올림한다", () => {
  const timer = createTimer(fakeClock([0, 10.4, 20.6]));
  timer.mark("load");
  const report = timer.report("limit");
  assertEquals(report.stages, { load: 10 });
  assertEquals(report.total, 21);
});
