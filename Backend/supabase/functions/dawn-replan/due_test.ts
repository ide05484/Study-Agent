import { assertEquals } from "jsr:@std/assert";
import { isDawnReplanDue } from "./due.ts";

const SEOUL = "Asia/Seoul";

Deno.test("서울은 현지 2시 정각부터 3시 59분 59초까지만 때가 된다", () => {
  assertEquals(
    isDawnReplanDue(new Date("2026-12-02T01:59:59+09:00"), SEOUL, null),
    false,
  );
  assertEquals(
    isDawnReplanDue(new Date("2026-12-02T02:00:00+09:00"), SEOUL, null),
    true,
  );
  assertEquals(
    isDawnReplanDue(new Date("2026-12-02T03:59:59+09:00"), SEOUL, null),
    true,
  );
  assertEquals(
    isDawnReplanDue(new Date("2026-12-02T04:00:00+09:00"), SEOUL, null),
    false,
  );
});

Deno.test("그 공부 날짜에 이미 나눴으면 때가 되지 않는다", () => {
  const now = new Date("2026-12-02T03:10:00+09:00");
  assertEquals(isDawnReplanDue(now, SEOUL, "2026-12-02"), false);
  assertEquals(isDawnReplanDue(now, SEOUL, "2026-12-01"), true);
  assertEquals(isDawnReplanDue(now, SEOUL, null), true);
});

Deno.test("사용자 시간대 기준으로 본다(Asia/Kolkata)", () => {
  // 현지 01:40, 02:40
  assertEquals(
    isDawnReplanDue(new Date("2026-12-01T20:10:00Z"), "Asia/Kolkata", null),
    false,
  );
  assertEquals(
    isDawnReplanDue(new Date("2026-12-01T21:10:00Z"), "Asia/Kolkata", null),
    true,
  );
});

Deno.test("서머타임이 시작되는 날에도 현지 3시대는 때가 된다", () => {
  // 뉴욕 2027-03-14 현지 03:10(EDT)
  assertEquals(
    isDawnReplanDue(
      new Date("2027-03-14T07:10:00Z"),
      "America/New_York",
      null,
    ),
    true,
  );
});

Deno.test("모르는 시간대는 예외 없이 false", () => {
  assertEquals(
    isDawnReplanDue(
      new Date("2026-12-02T03:10:00+09:00"),
      "Nowhere/City",
      null,
    ),
    false,
  );
});
