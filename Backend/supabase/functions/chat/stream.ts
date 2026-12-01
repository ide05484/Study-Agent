// 답변 GPT 경로에서 코치 답변을 조각으로 흘려보내는 NDJSON 이벤트.
// OpenAI·Supabase를 import하지 않는 순수 모듈이다.
// 같은 형식이 화면 쪽 Frontend/src/interfaces/chat.ts의 `StreamEvent`에도 있다.

import type { ChatResult } from "./response.ts";

// 스트림 한 줄. delta는 GPT가 새로 만든 글 조각이고, done은 저장이 끝난 ChatResponse다.
// M은 메시지 행 타입이다(여기서 db.ts를 부르지 않으려고 부르는 쪽이 정한다)
export type StreamEvent<M = unknown> =
  | { type: "delta"; text: string }
  | { type: "done"; response: ChatResult<M> };

// NDJSON 한 줄(JSON 하나 + 줄바꿈). 글 안의 개행은 JSON 이스케이프되어 줄이 쪼개지지 않는다
export function encodeEvent(event: StreamEvent): string {
  return `${JSON.stringify(event)}\n`;
}

// 조각 사이가 idleMs를 넘으면 onIdle을 한 번 부르고(보통 응답을 abort한다) 그 뒤
// 원래 스트림이 던지는 오류를 그대로 흘린다. 첫 조각까지의 시간도 같은 마감으로 본다.
// 스트리밍은 fetch 타임아웃이 헤더를 받는 순간 풀려서 중간에 멈춘 응답을 끊지 못하므로 이 마감이 필요하다
export async function* withIdleDeadline(
  deltas: AsyncIterable<string>,
  idleMs: number,
  onIdle: () => void,
): AsyncIterable<string> {
  let timer = setTimeout(onIdle, idleMs);
  try {
    for await (const delta of deltas) {
      clearTimeout(timer);
      yield delta;
      timer = setTimeout(onIdle, idleMs);
    }
  } finally {
    clearTimeout(timer);
  }
}

// 조각마다 send로 delta를 보내고, 모두 모은 전체 글을 돌려준다.
// 화면이 끊겨 send가 던져도 삼키고 끝까지 받는다(코치 답변을 저장하려면 전체 글이 필요하다)
export async function forwardDeltas(
  deltas: AsyncIterable<string>,
  send: (event: StreamEvent) => void,
): Promise<string> {
  let text = "";
  for await (const delta of deltas) {
    text += delta;
    try {
      send({ type: "delta", text: delta });
    } catch {
      // 화면이 더 받지 못하는 것뿐이므로 남은 조각을 계속 모은다
    }
  }
  return text;
}
