import { assertEquals } from "jsr:@std/assert";
import { secretMatches } from "./secret.ts";

Deno.test("같은 비밀 값이면 true", async () => {
  assertEquals(await secretMatches("abc123", "abc123"), true);
});

Deno.test("다른 값이면 false", async () => {
  assertEquals(await secretMatches("abc124", "abc123"), false);
});

Deno.test("길이가 다르면 false", async () => {
  assertEquals(await secretMatches("abc", "abc123"), false);
  assertEquals(await secretMatches("abc123456", "abc123"), false);
});

Deno.test("보낸 값이 없으면 false", async () => {
  assertEquals(await secretMatches(null, "abc123"), false);
});

Deno.test("함수 쪽 비밀 값이 없으면 false", async () => {
  assertEquals(await secretMatches("abc123", undefined), false);
});

Deno.test("둘 다 빈 문자열이어도 false", async () => {
  assertEquals(await secretMatches("", ""), false);
});
