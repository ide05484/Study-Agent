// 공부 마무리 문구. OpenAI·Supabase를 import하지 않는 순수 모듈이다.
import { formatMinutes } from "../_shared/units.ts";
import type {
  ChatAction,
  StudyTimeAskAction,
  WrapUpAction,
} from "./actions.ts";
import type { Intent } from "./analysis.ts";
import type { AskedAbout } from "./analysisPrompt.ts";
import { CHOICE_EXPIRED_TEXT } from "./bookDraft.ts";
import { TARGET_EXPIRED_TEXT } from "./bookTarget.ts";

export const WRAP_UP_QUESTION = "오늘은 여기서 마무리할까요?";
export const WRAP_UP_NO_TEXT = "좋아요, 조금만 더 해 봐요. 화이팅!";
// 이미 답했거나 뒤에 다른 메시지가 온 마무리 칩
export const WRAP_UP_EXPIRED_TEXT = "이 확인은 끝났어요.";

// 끝난 칩의 문구. 교재 칩은 교재 문구, 목표일 칩은 목표일 문구, 나머지와 종류를 모르는 칩은 공통 문구다
export function expiredConfirmText(kind: ChatAction["kind"] | null): string {
  if (kind === "book_add") return CHOICE_EXPIRED_TEXT;
  if (kind === "book_target") return TARGET_EXPIRED_TEXT;
  return WRAP_UP_EXPIRED_TEXT;
}
export const WRAP_UP_ACTION: WrapUpAction = {
  kind: "wrap_up",
  step: "confirm",
};

export function appendWrapUp(text: string): string {
  return `${text}\n\n${WRAP_UP_QUESTION}`;
}

// 이번 답 끝에 마무리 질문과 칩을 붙일지. 공부를 마치려는 말(wrapUp)이어도
// 교재 추가·목표일·사용법 답, 순공시간을 되묻는 답(studyTimeAsk), 직전에 순공시간을 물은 뒤의 답(asked가 study_time)이면 false다
export function isWrapUpNeeded(
  p: {
    wrapUp: boolean;
    intent: Intent;
    studyTimeAsk: boolean;
    asked: AskedAbout;
  },
): boolean {
  if (!p.wrapUp || p.studyTimeAsk || p.asked === "study_time") return false;
  return p.intent !== "book_add" && p.intent !== "book_target" &&
    p.intent !== "usage";
}

// total이 0이면 분량 문장을 뺀다(오늘 분량이 없거나 조회에 실패했을 때)
export function wrapUpYesText(
  p: { minutes: number | null; done: number; total: number },
): { text: string; action: StudyTimeAskAction | null } {
  if (p.minutes === null) {
    return {
      text: "오늘도 수고했어요.\n\n오늘 순공시간은 얼마나 됐나요?",
      action: { kind: "study_time_ask" },
    };
  }
  const plan = p.total > 0 ? `, 분량 ${p.total}개 중 ${p.done}개 끝냈어요` : "";
  return {
    text: `오늘 순공 ${formatMinutes(p.minutes)}${plan}. 푹 쉬고 내일 봐요.`,
    action: null,
  };
}
