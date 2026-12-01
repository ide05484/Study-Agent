// chat에서 OpenAI를 부르는 유일한 파일. 메시지 분석 1번 + 답변 1번까지, 다시 시도하지 않는다.
import { MODEL, openai } from "../_shared/openai.ts";
import {
  type Analysis,
  ANALYSIS_SCHEMA,
  type BookRef,
  type Intent,
  parseAnalysis,
} from "./analysis.ts";
import type { BookDraft } from "./bookDraft.ts";
import {
  analysisInstructions,
  type AskedAbout,
  bundleInput,
} from "./analysisPrompt.ts";
import {
  type CoachContext,
  formatCoachContext,
  type HistoryMessage,
} from "./context.ts";
import { replyInstructions, type ReplyOptions } from "./reply.ts";
import { withIdleDeadline } from "./stream.ts";

const ANALYZE_MAX_OUTPUT_TOKENS = 1500;
const REPLY_MAX_OUTPUT_TOKENS = 2000;
// 분석 호출의 생각 수준. 분석 시간은 생각 토큰을 따라가므로 Task 10a의 비교 결과
// (`npm run analyze:compare`)로 정한다. 답변 호출은 "low"로 따로 둔다
const ANALYZE_REASONING_EFFORT = "low";
// 분석 호출의 모델. 답변은 MODEL 그대로다. 비교 결과(`npm run analyze:compare`, Task 10b)로 정하며
// 정확도가 MODEL과 같을 때만 더 작은 모델로 바꾼다. 추론 모델이 아니면 reasoning을 빼야 한다
const ANALYZE_MODEL = MODEL;
// SDK 기본 재시도(2번)를 끈다. 실패하면 analysis_failed나 대체 답변으로 끝낸다.
// timeout(ms)은 함수가 끝나기 전에 대체 답변을 저장할 시간을 남기려고 둔다
const ANALYZE_REQUEST_OPTIONS = { maxRetries: 0, timeout: 20_000 };
// 답변은 스트리밍이라 이 timeout이 헤더를 받는 순간 풀린다(응답을 받는 중에는 끊지 않는다).
// 그래서 조각 사이가 멈추는 경우는 REPLY_IDLE_TIMEOUT_MS로 따로 끊는다
const REPLY_REQUEST_OPTIONS = { maxRetries: 0, timeout: 30_000 };
// 조각 사이(첫 조각까지 포함) 마감. 조각은 보통 1초 안에 이어지고 첫 조각까지는 reasoning으로
// 몇 초 걸리므로 넉넉히 두되, 멈춘 응답은 Edge Function이 끝나기 전에 끊어 대체 답변을 저장한다.
// 전체 마감을 두면 정상적으로 길게 쓰는 답변을 끊게 되므로 유휴 마감만 둔다
const REPLY_IDLE_TIMEOUT_MS = 15_000;

interface LlmResponse {
  status?: string;
  usage?: unknown;
}

// 토큰 사용량을 남기고, 끝까지 만들지 못한 응답(incomplete 등)은 실패로 본다
function checkResponse(call: "analyze" | "reply", response: LlmResponse) {
  console.log(JSON.stringify({ call, usage: response.usage ?? null }));
  if (response.status !== "completed") {
    throw new Error(`${call}_${response.status ?? "unknown"}`);
  }
}

export async function analyzeMessage(
  contents: string[],
  books: BookRef[],
  today: string,
  pending: BookDraft | null,
  asked: AskedAbout,
): Promise<Analysis> {
  const response = await openai.responses.create({
    model: ANALYZE_MODEL,
    reasoning: { effort: ANALYZE_REASONING_EFFORT },
    max_output_tokens: ANALYZE_MAX_OUTPUT_TOKENS,
    instructions: analysisInstructions(
      books,
      today,
      pending,
      asked,
      contents.length > 1,
    ),
    input: bundleInput(contents),
    text: {
      format: {
        type: "json_schema",
        name: "chat_analysis",
        strict: true,
        schema: ANALYSIS_SCHEMA,
      },
    },
  }, ANALYZE_REQUEST_OPTIONS);
  checkResponse("analyze", response);
  return parseAnalysis(JSON.parse(response.output_text), books);
}

// 답변 GPT에 넘기는 것. 지침·문맥 조립에 필요한 값이 모두 들어 있다
export interface ReplyParams {
  content: string;
  intent: Intent;
  ctx: CoachContext;
  history: HistoryMessage[];
  // formatKnowledge 결과. 없으면 ""
  knowledge: string;
  options: ReplyOptions;
}

// 답변 지침(말투·의도별 지침 + 공부 현황 + 공부법)과 대화 입력을 조립한다
function replyPrompt(params: ReplyParams) {
  const knowledgeBlock = params.knowledge
    ? `\n\n아래는 참고할 공부법이다.\n${params.knowledge}`
    : "";
  const instructions = `${replyInstructions(params.intent, params.options)}

아래는 이 수험생의 공부 현황이다. 여기 있는 수치와 사실만 말한다.
${formatCoachContext(params.ctx)}${knowledgeBlock}`;

  return {
    instructions,
    input: [
      ...params.history.map((m) => ({ role: m.role, content: m.content })),
      { role: "user" as const, content: params.content },
    ],
  };
}

// 코치 답변을 글 조각으로 흘려보낸다. 조각을 다 흘린 뒤
// 완성되지 않은 응답(incomplete 등)이나 빈 답은 실패로 던져 부르는 쪽이 대체 답변으로 가게 한다.
// 조각이 중간에 멈추면 유휴 마감으로 응답을 끊고, 그 오류도 같은 길로 나간다
export async function* streamReply(
  params: ReplyParams,
): AsyncIterable<string> {
  const { instructions, input } = replyPrompt(params);
  const aborter = new AbortController();
  const stream = await openai.responses.create({
    model: MODEL,
    reasoning: { effort: "low" },
    max_output_tokens: REPLY_MAX_OUTPUT_TOKENS,
    instructions,
    input,
    stream: true,
  }, { ...REPLY_REQUEST_OPTIONS, signal: aborter.signal });

  let final: LlmResponse | null = null;
  // 끝 이벤트는 여기서 모으고 글 조각만 흘려보낸다
  async function* deltas(): AsyncIterable<string> {
    for await (const event of stream) {
      if (event.type === "response.output_text.delta") {
        yield event.delta;
      } else if (
        event.type === "response.completed" ||
        event.type === "response.incomplete" ||
        event.type === "response.failed"
      ) {
        final = event.response;
      }
    }
  }

  let text = "";
  const deadlined = withIdleDeadline(
    deltas(),
    REPLY_IDLE_TIMEOUT_MS,
    () => aborter.abort(new Error("reply_idle_timeout")),
  );
  for await (const delta of deadlined) {
    text += delta;
    yield delta;
  }
  // 끝 이벤트 없이 스트림이 닫혔으면 완성되지 않은 응답과 같이 실패로 본다
  checkResponse("reply", final ?? {});
  if (!text.trim()) throw new Error("reply_empty");
}
