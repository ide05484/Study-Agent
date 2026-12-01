import { assertEquals, assertRejects } from "jsr:@std/assert";
import {
  encodeEvent,
  forwardDeltas,
  type StreamEvent,
  withIdleDeadline,
} from "./stream.ts";

// 조각을 차례로 흘려보내는 가짜 스트림
async function* deltasOf(texts: string[]): AsyncIterable<string> {
  for (const text of texts) yield text;
}

Deno.test("encodeEvent는 줄바꿈으로 끝나는 JSON 한 줄이다", () => {
  const line = encodeEvent({ type: "delta", text: "오늘도" });
  assertEquals(line, '{"type":"delta","text":"오늘도"}\n');
  assertEquals(JSON.parse(line), { type: "delta", text: "오늘도" });
});

Deno.test("개행이 든 한글 글도 한 줄로 담긴다", () => {
  const text = "기록했어요.\n국어 진도 40%\n오늘도 수고했어요.";
  const line = encodeEvent({ type: "delta", text });
  // 끝의 \n 하나만 줄바꿈이고 글 안의 개행은 이스케이프된다
  assertEquals(line.split("\n").length, 2);
  assertEquals(JSON.parse(line).text, text);
});

Deno.test("done 이벤트도 JSON 한 줄로 돌려진다", () => {
  const event: StreamEvent = {
    type: "done",
    response: {
      messages: [{ id: "m1" }],
      logged: true,
      planChanged: false,
      replanFailed: false,
      superseded: false,
    },
  };
  const line = encodeEvent(event);
  assertEquals(line.endsWith("\n"), true);
  assertEquals(JSON.parse(line), event);
});

Deno.test("forwardDeltas는 조각을 순서대로 보내고 합친 글을 돌려준다", async () => {
  const sent: StreamEvent[] = [];
  const text = await forwardDeltas(
    deltasOf(["기록", "했어요.", " 오늘도 수고했어요."]),
    (event) => sent.push(event),
  );
  assertEquals(text, "기록했어요. 오늘도 수고했어요.");
  assertEquals(sent, [
    { type: "delta", text: "기록" },
    { type: "delta", text: "했어요." },
    { type: "delta", text: " 오늘도 수고했어요." },
  ]);
});

Deno.test("send가 중간에 던져도 남은 조각을 끝까지 받는다", async () => {
  const sent: string[] = [];
  let calls = 0;
  const text = await forwardDeltas(deltasOf(["가", "나", "다"]), (event) => {
    calls += 1;
    // 화면이 끊긴 상황: 둘째 조각을 보내다 실패한다
    if (calls === 2) throw new Error("stream closed");
    if (event.type === "delta") sent.push(event.text);
  });
  assertEquals(text, "가나다");
  assertEquals(sent, ["가", "다"]);
});

Deno.test("조각이 멈추면 유휴 마감으로 끊고 오류가 그대로 올라온다", async () => {
  let stop: ((reason: Error) => void) | null = null;
  // 첫 조각만 보내고 멈춘 응답. 끊기면(abort) 오류로 끝난다
  async function* stalled(): AsyncIterable<string> {
    yield "기록";
    await new Promise<void>((_, reject) => {
      stop = reject;
    });
  }
  let idleCalls = 0;
  const got: string[] = [];
  await assertRejects(
    async () => {
      for await (const delta of withIdleDeadline(stalled(), 5, () => {
        idleCalls += 1;
        stop?.(new Error("aborted"));
      })) {
        got.push(delta);
      }
    },
    Error,
    "aborted",
  );
  assertEquals(got, ["기록"]);
  assertEquals(idleCalls, 1);
});

Deno.test("조각이 계속 오면 유휴 마감으로 끊지 않는다", async () => {
  let idleCalls = 0;
  const text = await forwardDeltas(
    withIdleDeadline(deltasOf(["가", "나", "다"]), 10_000, () => {
      idleCalls += 1;
    }),
    () => {},
  );
  assertEquals(text, "가나다");
  // 끝난 뒤 남은 타이머도 없다(남으면 Deno 테스트가 누수로 잡는다)
  assertEquals(idleCalls, 0);
});

Deno.test("조각이 하나도 없으면 빈 글을 돌려준다", async () => {
  const sent: StreamEvent[] = [];
  const text = await forwardDeltas(deltasOf([]), (event) => sent.push(event));
  assertEquals(text, "");
  assertEquals(sent, []);
});
