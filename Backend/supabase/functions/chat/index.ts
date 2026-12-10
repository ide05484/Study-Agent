// [chat] 프론트엔드 채팅 화면이 메시지·칩 답을 보낼 때 부르는 단일 엔드포인트.
// 하루 첫 메시지는 이 함수를 거치지 않고 화면이 DB 함수 insert_first_message로 바로 저장한다.
// LLM으로 메시지를 분석해(analysis.ts가 검증) 학습 기록은 study_logs와 report_progress로, 순공시간은 record_study_time으로,
// 잘 맞은 방법은 study_tips로 저장하고 코치 말투로 답한다.
// 질문 답변에는 필요한 공부법(study_methods)과 잘 맞은 방법을 넣는다.
// 사용법·순공시간만·하루 상한은 답변 호출 없이 정해진 문구로 답한다. 학습 기록으로는 계획을 다시 나누지 않는다.
// 교재 추가는 정해진 문구로 되묻고 확인 칩(응/아니)을 받은 뒤에만 books에 저장하며(목표일을 함께 말했으면 그 회독 목표일도 함께), 저장하면 바로 계획을 다시 나눈다(_shared/replan.ts).
// 교재 하나의 목표 완독일도 같은 식으로 되묻고 확인 칩을 받은 뒤에만 books.round_targets에 저장하고, 그 교재만 내일부터 다시 나눈다(bookTarget.ts).
// 공부를 마치려는 말에는 답 끝에 마무리 질문과 칩을 붙이고, 그 칩은 정해진 문구로 답한다(wrapUp.ts).
// 답을 기다리는 동안 연달아 보낸 글은 처리 안 한 메시지로 묶어 한 번에 분석하고, 더 새 글이 온 요청은 저장·답변 없이 끝낸다(superseded).
// 응답 형식은 Frontend/src/interfaces/chat.ts의 `ChatRequest`/`ChatResponse`를 따른다.

import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DAILY_LIMIT_REPLY,
  DAILY_MESSAGE_LIMIT,
  STUDY_TIME_ASK,
  USAGE_GUIDE,
} from "../_shared/coach.ts";
import { addDays, studyDayKey, studyTimeDate } from "../_shared/date.ts";
import { replan, type ReplanResult } from "../_shared/replan.ts";
import {
  type ChatAction,
  type ConfirmAction,
  isConfirmAction,
  studyTimeAskAction,
} from "./actions.ts";
import type {
  Analysis,
  BookRef,
  StudyTimeReport,
  StudyTip,
} from "./analysis.ts";
import {
  type AskedAbout,
  bundleInput,
  type PendingDraft,
} from "./analysisPrompt.ts";
import {
  type BookAddAction,
  bookAddEdit,
  bookAddReply,
  completeDraft,
  confirmAnswer,
  EMPTY_DRAFT,
  roundTargetsFor,
  savedText,
  type SaveOutcome,
  targetRoundsFor,
} from "./bookDraft.ts";
import {
  type BookTargetAction,
  confirmTarget,
  EMPTY_TARGET_DRAFT,
  mergeTarget,
  nextRoundTargets,
  planTargetReply,
  TARGET_EDIT_TEXT,
  type TargetReply,
  targetSavedText,
} from "./bookTarget.ts";
import type { CoachContext } from "./context.ts";
import {
  type ChatMessageRow,
  claimUserMessages,
  countTodayUserMessages,
  discardUserMessage,
  insertBook,
  insertMessage,
  insertStudyTip,
  loadCoachContext,
  loadKnowledge,
  loadLastCoachMessage,
  loadMessageAction,
  loadProfileAndBooks,
  loadRecentMessages,
  loadStudyMinutes,
  loadTodayHistory,
  loadTodayTasks,
  loadUnhandledUserMessages,
  recordStudyLogs,
  saveRoundTarget,
  saveStudyTime,
  setMessageSubject,
} from "./db.ts";
import {
  formatKnowledge,
  knowledgeTopics,
  loadsTips,
  withoutSavedTip,
} from "./knowledge.ts";
import { analyzeMessage, type ReplyParams, streamReply } from "./llm.ts";
import { type ChatRequest, parseChatRequest } from "./request.ts";
import { chatResult } from "./response.ts";
import {
  fallbackReply,
  type RecordedLog,
  savedStudyTimeLabel,
  studyTimeReply,
  tipSavedReply,
} from "./reply.ts";
import { encodeEvent, forwardDeltas, type StreamEvent } from "./stream.ts";
import { createTimer, type Timer, type TimingPath } from "./timing.ts";
import {
  appendWrapUp,
  expiredConfirmText,
  isWrapUpNeeded,
  WRAP_UP_ACTION,
  WRAP_UP_NO_TEXT,
  wrapUpYesText,
} from "./wrapUp.ts";

const MAX_CONTENT_LENGTH = 1000;

// 코치 답변과 붙일 동작(칩). action이 있으면 받아 둔 초안이 다음 요청으로 이어진다
interface Reply {
  text: string;
  action: ChatAction | null;
}

// 답변 GPT가 필요한 길. params로 GPT를 부르고 받은 전체 글을 finish에 넣어 최종 답을 만든다.
// GPT가 실패하거나 빈 답이면 fallback을 쓴다(그래도 시간 로그의 path는 reply다)
interface GeneratePlan {
  params: ReplyParams;
  finish(text: string): Reply;
  fallback(): Reply;
}

// 답을 만드는 길. text면 정해진 글을 바로 저장해 JSON 한 번으로 돌려주고,
// generate면 답변 GPT 조각을 흘려보내는 스트림으로 돌려준다
type ReplyPlan =
  | { kind: "text"; reply: Reply; path: "fixed" | "reply" }
  | { kind: "generate"; plan: GeneratePlan };

// 처리가 끝난 응답과 시간 로그에 남길 길.
// path가 null이면 응답이 돌아간 뒤에도 본문이 흐르는 스트림이라 로그를 스트림 안에서 남긴다
interface Handled {
  response: Response;
  path: TimingPath | null;
}

export default {
  // 사용자 JWT 필수. ctx.supabase는 RLS가 적용되어 본인 데이터만 다룬다
  fetch: withSupabase({ auth: "user" }, async (req, ctx) => {
    const request = await readRequest(req);
    if (request === null) {
      return Response.json({ error: "invalid_content" }, { status: 400 });
    }
    const userId = ctx.userClaims?.id;
    if (!userId) {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }

    // 400·401은 재지 않는다. 정상·실패 어느 쪽이든 시간 로그는 한 번만 남긴다
    const timer = createTimer();
    try {
      const { response, path } = await handleMessage(
        ctx.supabase,
        userId,
        request,
        timer,
      );
      if (path !== null) logTiming(timer, path);
      return response;
    } catch (e) {
      // DB 오류 원문은 로그에만 남기고 응답에는 고정 코드만 보낸다
      console.error(JSON.stringify({ call: "handle", error: String(e) }));
      logTiming(timer, "failed");
      return errorResponse("server_error");
    }
  }),
};

// 시간 로그 한 줄. firstDelta는 요청 시작부터 첫 글자까지의 ms로, 스트림 길에서만 넣는다
// (단계가 아니라 겹치는 구간이라 mark로는 재지 못한다)
function logTiming(
  timer: Timer,
  path: TimingPath,
  firstDelta: number | null = null,
): void {
  const report = timer.report(path);
  if (firstDelta !== null) report.stages.first_delta = Math.round(firstDelta);
  console.log(JSON.stringify(report));
}

async function readRequest(req: Request): Promise<ChatRequest | null> {
  try {
    return parseChatRequest(await req.json(), MAX_CONTENT_LENGTH);
  } catch {
    return null;
  }
}

async function handleMessage(
  sb: SupabaseClient,
  userId: string,
  request: ChatRequest,
  timer: Timer,
): Promise<Handled> {
  const { profile, books } = await loadProfileAndBooks(sb);
  const now = new Date();
  const timezone = profile.timezone;
  // 오늘 = 공부 날짜(새벽 2시 전이면 전날). 채팅방·기록·분량 날짜가 모두 이 값이다
  const today = studyDayKey(now, timezone);

  // 칩·확답 글은 오늘의 마지막 메시지(사용자·코치 무관)가 확인 메시지일 때만 처리한다.
  // 글 분석에 넘길 받아 둔 초안과 직전 질문은 마지막 코치 메시지에서 읽는다(그 뒤에 처리 안 한 사용자 메시지가 있어도 이어진다).
  // 하루 상한 확인용 개수도 함께 읽는다(칩·확답 경로에서는 쓰지 않는다)
  const [[last = null], sentToday, lastCoach] = await Promise.all([
    loadRecentMessages(sb, today, timezone, 1),
    countTodayUserMessages(sb, today, timezone),
    loadLastCoachMessage(sb, today, timezone),
  ]);
  timer.mark("load");
  // 칩으로 답하는 확인 메시지(교재 확인·공부 마무리)
  const pending: ConfirmAction | null =
    last?.role === "assistant" && isConfirmAction(last.action)
      ? last.action
      : null;

  // 확인 칩 요청, 또는 확인 단계에서 확답 목록의 말로 보낸 글은 분석 없이 처리한다(하루 상한도 보지 않는다)
  const answerPending = async (
    answer: "yes" | "no",
    userText: string,
    valid: boolean,
    chipId: string | null,
  ): Promise<Handled> => ({
    response: await answerConfirm({
      sb,
      userId,
      today,
      timezone,
      last,
      pending: valid ? pending : null,
      chipId,
      answer,
      userText,
      timer,
    }),
    path: "chip",
  });

  if ("choice" in request) {
    const { choice } = request;
    return await answerPending(
      choice.answer,
      choice.answer === "yes" ? "응" : "아니",
      pending !== null && last?.id === choice.message_id,
      choice.message_id,
    );
  }
  const content = request.content;
  if (pending !== null) {
    const answer = confirmAnswer(content);
    if (answer !== null) {
      return await answerPending(answer, content, true, null);
    }
  }

  // 하루 상한을 넘으면 GPT를 부르지 않는다. 이 메시지는 처리한 것으로 넣어 묶음에 섞이지 않게 한다
  if (sentToday >= DAILY_MESSAGE_LIMIT) {
    const user = await insertMessage(
      sb,
      userId,
      "user",
      content,
      null,
      null,
      true,
    );
    timer.mark("insert");
    const assistant = await insertMessage(
      sb,
      userId,
      "assistant",
      DAILY_LIMIT_REPLY,
      null,
    );
    timer.mark("store");
    return {
      response: Response.json(chatResult([user, assistant])),
      path: "limit",
    };
  }

  // 사용자 메시지를 먼저 저장하고(과목은 분석 뒤에 채운다), 앞서 보내 아직 처리 안 한 메시지와 묶어 분석한다
  const inserted = await insertMessage(sb, userId, "user", content, null);
  timer.mark("insert");
  // 여기부터는 저장된 시각의 공부 날짜로 묶고 기록한다. 하루 경계(새벽 2시) 직전에 시작한 요청의 글이 다음 날로 저장돼도
  // 묶음 조회·처리 표시 범위에 들어가야 다음 날 다시 처리되지 않는다
  const day = studyDayKey(new Date(inserted.created_at), timezone);

  const coachAction = lastCoach?.action ?? null;
  const held: BookAddAction | null = coachAction?.kind === "book_add"
    ? coachAction
    : null;
  const heldTarget: BookTargetAction | null =
    coachAction?.kind === "book_target" ? coachAction : null;
  // 마지막 코치 메시지가 받아 둔 초안은 교재 추가나 목표일 중 하나뿐이다
  const pendingDraft: PendingDraft = held
    ? { book: held.draft }
    : heldTarget
    ? { target: heldTarget.draft }
    : null;
  const asked: AskedAbout = coachAction?.kind === "study_time_ask"
    ? "study_time"
    : coachAction?.kind === "time_available_ask"
    ? "time_available"
    : null;

  const outcome = await analyzeBundle({
    sb,
    inserted,
    day,
    timezone,
    books,
    pending: pendingDraft,
    asked,
    timer,
  });
  if (outcome.kind === "done") {
    return { response: outcome.response, path: outcome.path };
  }
  const { bundle, analysis } = outcome;

  // 처리 표시를 했으면 답변까지 끝까지 간다(다시 확인하지 않는다).
  // 과목 표시는 아래 저장과 나란히 돌리고, 던질 수 있는 저장은 예전 순서대로 잇는다
  // (학습 기록이 실패했는데 순공시간이 먼저 저장되면 다시 보낼 때 "1시간 더"가 두 번 더해진다)
  const user: ChatMessageRow = { ...inserted, subject: analysis.subject };
  // 첫 자리는 과목 표시(돌려주는 값 없음)
  const [, { recorded, savedTime, savedTip }] = await Promise.all([
    // 여기서 500을 내면 처리 표시한 묶음이 답 없이 사라지므로 과목 저장 실패는 로그만 남긴다
    setMessageSubject(sb, inserted.id, analysis.subject).catch((e) => {
      console.error(JSON.stringify({ call: "set_subject", error: String(e) }));
    }),
    (async () => {
      // 분석이 남긴 entry는 의도와 상관없이 학습 기록이다. 출처는 묶음의 마지막(이 메시지)이다
      const recorded = analysis.entries.length > 0
        ? await recordStudyLogs(
          sb,
          userId,
          day,
          user.id,
          analysis.entries,
          books,
        )
        : [];
      const savedTime = await saveReportedTime(
        sb,
        now,
        timezone,
        analysis.studyTime,
      );
      const savedTip = await saveTip(sb, userId, analysis.studyTip, user.id);
      return { recorded, savedTime, savedTip };
    })(),
  ]);
  timer.mark("save");
  // 순공시간을 말했는데 저장하지 못했으면(범위 밖) 다시 묻는다
  const studyTimeInvalid = analysis.studyTimeInvalid ||
    (analysis.studyTime !== null && savedTime === null);

  const plan = await buildReply({
    sb,
    // 분석과 같은 길이 상한(최근 10개·4000자)으로 자른다
    content: bundleInput(bundle.map((m) => m.content)),
    analysis,
    recorded,
    savedTime,
    studyTimeInvalid,
    savedTip,
    today: day,
    timezone,
    examDate: profile.exam_date,
    books,
    bundleIds: bundle.map((m) => m.id),
    pending: held ?? heldTarget,
    asked,
    timer,
  });
  // 기록은 있는데 순공시간을 저장하지 못했으면 답 끝에 다시 묻는 문장을 붙인다
  // (스트림 길에서는 전체 글을 받은 뒤에 붙는다)
  const withStudyTimeAsk = (reply: Reply): Reply =>
    recorded.length > 0 && studyTimeInvalid
      ? { ...reply, text: `${reply.text}\n${STUDY_TIME_ASK}` }
      : reply;
  const logged = recorded.length > 0;

  if (plan.kind === "text") {
    const reply = withStudyTimeAsk(plan.reply);
    const assistant = await insertMessage(
      sb,
      userId,
      "assistant",
      reply.text,
      analysis.subject,
      reply.action,
    );
    timer.mark("store");
    return {
      response: Response.json(chatResult([user, assistant], { logged })),
      path: plan.path,
    };
  }

  // 답변 GPT가 필요한 길만 조각을 흘려보낸다. 코치 메시지 저장과 시간 로그는 스트림 안에서 끝낸다
  return {
    response: new Response(
      replyStream({
        sb,
        userId,
        user,
        plan: plan.plan,
        subject: analysis.subject,
        logged,
        withStudyTimeAsk,
        timer,
      }),
      { headers: { "content-type": "application/x-ndjson" } },
    ),
    path: null,
  };
}

// 답변 GPT 경로의 응답 본문(NDJSON 한 줄씩).
// 조각을 delta로 보내고, 모은 전체 글로 최종 답을 만들어 코치 메시지를 저장한 뒤
// done으로 JSON 경로와 같은 ChatResponse를 보낸다.
// 화면이 끊겨 보내기가 실패해도 저장까지 끝까지 가고, 저장이 실패하면 done 없이 오류로 닫는다
function replyStream(p: {
  sb: SupabaseClient;
  userId: string;
  user: ChatMessageRow;
  plan: GeneratePlan;
  subject: ChatMessageRow["subject"];
  logged: boolean;
  withStudyTimeAsk: (reply: Reply) => Reply;
  timer: Timer;
}): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      const send = (event: StreamEvent): void => {
        controller.enqueue(encoder.encode(encodeEvent(event)));
      };
      // 요청 시작부터 첫 글자까지 걸린 ms(사용자가 실제로 기다린 시간)
      let firstDelta: number | null = null;
      const work = (async () => {
        try {
          let reply: Reply;
          try {
            const text = await forwardDeltas(
              streamReply(p.plan.params),
              (event) => {
                // report는 타이머를 바꾸지 않는다. 여기서는 요청 시작부터의 total만 쓴다
                firstDelta ??= p.timer.report("reply").total;
                send(event);
              },
            );
            p.timer.mark("reply");
            reply = p.plan.finish(text.trim());
          } catch (e) {
            p.timer.mark("reply");
            console.error(JSON.stringify({ call: "reply", error: String(e) }));
            reply = p.plan.fallback();
          }
          reply = p.withStudyTimeAsk(reply);

          let assistant: ChatMessageRow;
          try {
            assistant = await insertMessage(
              p.sb,
              p.userId,
              "assistant",
              reply.text,
              p.subject,
              reply.action,
            );
          } catch (e) {
            // 저장하지 못하면 done 없이 오류로 닫는다(화면은 done 없이 끝난 스트림을 실패로 본다)
            console.error(JSON.stringify({ call: "store", error: String(e) }));
            p.timer.mark("store");
            logTiming(p.timer, "failed", firstDelta);
            controller.error(new Error("store_failed"));
            return;
          }
          p.timer.mark("store");
          // 응답은 시간 로그 전에 만든다. 여기서 던지면 바깥 catch가 시간 로그를 한 번 남기고
          // 오류로 닫는다(done도 close도 없이 스트림이 남지 않게)
          const response = chatResult([p.user, assistant], {
            logged: p.logged,
          });
          logTiming(p.timer, "reply", firstDelta);
          try {
            send({ type: "done", response });
            controller.close();
          } catch {
            // 화면이 이미 끊겼다. 저장은 끝났으므로 더 할 일이 없다
          }
        } catch (e) {
          // 어디서 터졌든 요청당 시간 로그 한 줄은 남긴다(이 자리는 fetch 핸들러의 catch가 받지 못한다)
          console.error(JSON.stringify({ call: "stream", error: String(e) }));
          logTiming(p.timer, "failed", firstDelta);
          try {
            controller.error(new Error("stream_failed"));
          } catch {
            // 이미 닫힌 스트림이다
          }
        }
      })();
      // 응답 본문을 돌려준 뒤에도 저장이 끝나야 하므로 런타임에 작업을 붙인다
      keepAlive(work);
      return work;
    },
  });
}

// Supabase Edge Runtime에서만 있는 전역(Deno 타입에 없어 좁게 선언한다).
// 응답을 돌려준 뒤에도 끝나야 하는 작업을 붙인다
declare const EdgeRuntime:
  | { waitUntil?(work: Promise<unknown>): void }
  | undefined;

// 응답 뒤 작업이 끊기지 않게 런타임에 알린다. 이 전역이 없는 환경(로컬 deno check·테스트)에서는 그냥 넘긴다.
// 끊기지 않는지 실측은 Task 11
function keepAlive(work: Promise<unknown>): void {
  try {
    if (typeof EdgeRuntime !== "undefined") EdgeRuntime?.waitUntil?.(work);
  } catch (e) {
    console.error(JSON.stringify({ call: "wait_until", error: String(e) }));
  }
}

// 이 요청이 답할 묶음과 분석. 답할 차례가 아니거나(밀림) claim 전에 실패했으면 바로 돌려줄 응답과 그 길
type BundleOutcome =
  | {
    kind: "claimed";
    bundle: { id: string; content: string }[];
    analysis: Analysis;
  }
  | { kind: "done"; response: Response; path: TimingPath };

// 저장한 사용자 메시지(inserted)를 앞서 보내 아직 처리 안 한 메시지와 묶어 분석하고 처리 표시(claim)한다.
// day는 inserted가 저장된 시각의 공부 날짜다
async function analyzeBundle(p: {
  sb: SupabaseClient;
  inserted: ChatMessageRow;
  day: string;
  timezone: string;
  books: BookRef[];
  // 마지막 코치 메시지에 받아 둔 교재·목표일 초안과 직전 질문
  pending: PendingDraft;
  asked: AskedAbout;
  timer: Timer;
}): Promise<BundleOutcome> {
  const { sb, inserted, day, timezone, timer } = p;
  const done = (response: Response, path: TimingPath): BundleOutcome => ({
    kind: "done",
    response,
    path,
  });
  // 여기부터 claim 결과가 나오기 전까지 실패하면 failBeforeClaim이 이 메시지를 지울지 남길지 정한다
  const failBefore = async (failure: Response) => {
    const { response, path } = await failBeforeClaim(
      sb,
      inserted,
      day,
      timezone,
      failure,
    );
    return done(response, path);
  };

  let bundle: { id: string; content: string }[];
  try {
    const unhandled = await loadUnhandledUserMessages(sb, day, timezone);
    timer.mark("bundle");
    // 이 메시지 뒤에 온 글은 그 요청이 묶는다. 목록에 없으면 더 새 요청이 이미 이 메시지까지 묶어 처리 표시했다
    const end = unhandled.findIndex((m) => m.id === inserted.id);
    if (end < 0) return done(supersededResponse(inserted), "superseded");
    bundle = unhandled.slice(0, end + 1);
  } catch (e) {
    timer.mark("bundle");
    console.error(JSON.stringify({ call: "load_bundle", error: String(e) }));
    return await failBefore(errorResponse("server_error"));
  }

  let analysis: Analysis;
  try {
    analysis = await analyzeMessage(
      bundle.map((m) => m.content),
      p.books,
      day,
      p.pending,
      p.asked,
    );
    timer.mark("analyze");
  } catch (e) {
    timer.mark("analyze");
    console.error(JSON.stringify({ call: "analyze", error: String(e) }));
    return await failBefore(
      Response.json({ error: "analysis_failed" }, { status: 502 }),
    );
  }

  let claimed: boolean;
  try {
    claimed = await claimUserMessages(sb, inserted.id, day, timezone);
    timer.mark("claim");
  } catch (e) {
    timer.mark("claim");
    console.error(JSON.stringify({ call: "claim", error: String(e) }));
    return await failBefore(errorResponse("server_error"));
  }
  // 분석하는 동안 더 새 글이 왔으면 그 요청이 이 메시지까지 묶어 답한다. 여기서는 아무것도 저장하지 않는다
  if (!claimed) return done(supersededResponse(inserted), "superseded");
  return { kind: "claimed", bundle, analysis };
}

// 분석이 순공시간을 남겼으면 공부 날짜로 저장하고 그날 합계를 돌려준다.
// 말하지 않았거나 값이 범위를 벗어나 저장하지 못하면 null
async function saveReportedTime(
  sb: SupabaseClient,
  now: Date,
  timezone: string,
  report: StudyTimeReport | null,
): Promise<{ total: number; date: string } | null> {
  if (!report) return null;
  const date = studyTimeDate(now, timezone, report.day);
  const total = await saveStudyTime(sb, date, report);
  return total === null ? null : { total, date };
}

// 잘 맞은 방법도 의도와 상관없이 저장한다. 실패하거나 이미 있으면 null(답변에서 적어 뒀다고 하지 않는다)
async function saveTip(
  sb: SupabaseClient,
  userId: string,
  tip: StudyTip | null,
  messageId: string,
): Promise<StudyTip | null> {
  if (!tip) return null;
  try {
    if (await insertStudyTip(sb, userId, tip, messageId)) return tip;
  } catch (e) {
    console.error(JSON.stringify({ call: "tip", error: String(e) }));
  }
  return null;
}

// 더 새 요청이 묶어 답하는 요청. 저장한 사용자 메시지만 돌려준다
function supersededResponse(user: ChatMessageRow): Response {
  return Response.json(chatResult([user], { superseded: true }));
}

// 사용자 메시지를 저장한 뒤 claim 결과가 나오기 전에 실패했을 때.
// 더 새 처리 안 한 글이 없으면 이 메시지를 지우고 원래 오류를 돌려준다(화면이 입력 글을 되돌려 다시 보낸다).
// 더 새 글이 있거나 이미 처리됐으면 그 요청이 이 메시지까지 묶어 처리하므로 남기고 밀림으로 끝낸다
// (지우고 다시 보내게 하면 같은 기록이 두 번 저장된다). 정리 자체가 실패하면 로그만 남기고 원래 오류를 돌려준다
async function failBeforeClaim(
  sb: SupabaseClient,
  inserted: ChatMessageRow,
  today: string,
  timezone: string,
  failure: Response,
): Promise<{ response: Response; path: TimingPath }> {
  try {
    if (!await discardUserMessage(sb, inserted.id, today, timezone)) {
      return { response: supersededResponse(inserted), path: "superseded" };
    }
  } catch (e) {
    console.error(JSON.stringify({ call: "discard", error: String(e) }));
  }
  return { response: failure, path: "failed" };
}

// 확인 칩(또는 같은 뜻의 글)을 처리한다. GPT를 부르지 않는다.
// 이 경로의 사용자 메시지는 처리한 것으로 넣어 묶음에 섞이지 않게 한다.
// pending은 칩이 유효하고 확인 단계일 때만 값이 있고, kind(교재 확인·공부 마무리)로 처리를 나눈다.
// chipId는 칩 요청이 누른 메시지 id(확답 글이면 null)로, 끝난 칩의 종류를 알 때만 쓴다
async function answerConfirm(p: {
  sb: SupabaseClient;
  userId: string;
  today: string;
  timezone: string;
  last: ChatMessageRow | null;
  pending: ConfirmAction | null;
  chipId: string | null;
  answer: "yes" | "no";
  userText: string;
  timer: Timer;
}): Promise<Response> {
  const { sb, userId, pending, timer } = p;
  const user = await insertMessage(
    sb,
    userId,
    "user",
    p.userText,
    pending?.kind === "book_add" ? pending.draft.subject : null,
    null,
    true,
  );
  timer.mark("insert");

  // 같은 칩을 거의 동시에 두 번 보내도 한쪽만 통하게, 방금 넣은 메시지 바로 앞이 확인 메시지인지 다시 본다
  const complete = pending?.kind === "book_add"
    ? completeDraft(pending.draft)
    : null;
  const [first, second] = await loadRecentMessages(sb, p.today, p.timezone, 2);
  timer.mark("load");
  const fresh = pending !== null && p.last !== null && first?.id === user.id &&
    second?.id === p.last.id;

  // 아래에서 답을 정하지 못하면 끝난 확인 문구로 답한다
  let text: string | null = null;
  let action: ChatAction | null = null;
  let planChanged = false;
  let replanFailed = false;

  if (fresh && pending?.kind === "wrap_up") {
    if (p.answer === "no") {
      text = WRAP_UP_NO_TEXT;
    } else {
      // 순공시간과 분량 모두 공부 날짜(새벽 2시 전이면 전날)로 읽는다.
      // 문구만 고르는 조회라 실패하면 로그만 남기고 순공시간·분량 없이 답한다
      let minutes: number | null = null;
      let done = 0;
      let total = 0;
      try {
        const [loaded, tasks] = await Promise.all([
          loadStudyMinutes(sb, p.today),
          loadTodayTasks(sb, p.today),
        ]);
        minutes = loaded;
        done = tasks.filter((t) => t.status === "done").length;
        total = tasks.length;
      } catch (e) {
        console.error(
          JSON.stringify({ call: "wrap_up_status", error: String(e) }),
        );
      }
      timer.mark("context");
      ({ text, action } = wrapUpYesText({ minutes, done, total }));
    }
  } else if (fresh && pending?.kind === "book_add" && complete) {
    if (p.answer === "no") {
      ({ text, action } = bookAddEdit(pending));
    } else {
      const target = pending.target ?? null;
      // 저장한 값과 사용자에게 알리는 문구가 같은 회독을 쓰도록 한 번만 올린다
      const saved = {
        ...complete,
        target_rounds: targetRoundsFor(complete, target),
      };
      const book = await insertBook(sb, userId, saved, roundTargetsFor(target));
      // 교재는 남기고 재분배 실패는 화면이 다시 시도하게 알린다
      let result: ReplanResult | null = null;
      try {
        result = await replan(sb, userId);
      } catch (e) {
        console.error(JSON.stringify({ call: "replan", error: String(e) }));
      }
      timer.mark("save");
      let outcome: SaveOutcome;
      if (!result) {
        outcome = { kind: "failed" };
        replanFailed = true;
      } else if (result.skipped) {
        outcome = result.skipped === "exam_passed"
          ? { kind: "exam_passed" }
          : { kind: "no_exam" };
        planChanged = true;
      } else {
        const line = result.tasks.find((t) =>
          t.book_id === book.id && t.task_date === p.today
        );
        outcome = {
          kind: "planned",
          today: line
            ? { start_unit: line.start_unit, end_unit: line.end_unit }
            : null,
        };
        planChanged = true;
      }
      text = savedText(saved, outcome, target);
    }
  } else if (fresh && pending?.kind === "book_target") {
    if (p.answer === "no") {
      text = TARGET_EDIT_TEXT;
      action = { kind: "book_target", step: "edit", draft: pending.draft };
    } else {
      const saved = await saveTarget(sb, userId, p.today, pending.draft);
      timer.mark("save");
      ({ text, action, planChanged, replanFailed } = saved);
    }
  }
  text ??= await expiredText(sb, pending, p.chipId);
  timer.mark("load");

  const assistant = await insertMessage(
    sb,
    userId,
    "assistant",
    text,
    null,
    action,
  );
  timer.mark("store");
  return Response.json(
    chatResult([user, assistant], { planChanged, replanFailed }),
  );
}

// 목표일 확인 칩이 "응"일 때. 그 사이 교재가 지워지거나 분량이 바뀌었을 수 있어 교재를 다시 읽고
// 같은 판단을 한 번 더 한다(confirmTarget). 여전히 확인 단계가 아니거나 사용자가 본 회독·날짜와 달라졌으면
// 저장하지 않고 그 말(새 확인 칩 포함)로 되묻는다.
// 저장하고 나면 그 교재는 내일부터 다시 나눈다(다른 교재는 평소 재분배와 같다).
// 재분배가 실패해도 목표일은 남긴다. 교재 추가와 달리 replanFailed는 알리지 않는다:
// 화면의 자동 재시도(regeneratePlan)는 전체를 오늘부터 다시 나눠 오늘 분량이 바뀌므로 목표일 경로는 쓰지 않는다.
// 사용자가 목표일을 다시 말하면 그때 다시 나눈다
async function saveTarget(
  sb: SupabaseClient,
  userId: string,
  today: string,
  draft: BookTargetAction["draft"],
): Promise<
  {
    text: string;
    action: ChatAction | null;
    planChanged: boolean;
    replanFailed: boolean;
  }
> {
  const { profile, books } = await loadProfileAndBooks(sb);
  const confirmed = confirmTarget(books, draft, today, profile.exam_date);
  if (confirmed.kind === "again") {
    return {
      text: confirmed.reply.text,
      action: targetReplyAction(confirmed.reply),
      planChanged: false,
      replanFailed: false,
    };
  }
  const { book, round, date } = confirmed;
  await saveRoundTarget(
    sb,
    book.id,
    nextRoundTargets(book, round, date),
    confirmed.raiseRounds,
  );

  let result: ReplanResult | null = null;
  try {
    result = await replan(sb, userId, { fromTomorrowBookIds: [book.id] });
  } catch (e) {
    console.error(JSON.stringify({ call: "replan", error: String(e) }));
  }
  if (!result) {
    return {
      text: targetSavedText(book, round, date, null, "failed"),
      action: null,
      planChanged: false,
      replanFailed: false,
    };
  }
  if (result.skipped) {
    const skipped = result.skipped === "exam_passed"
      ? "exam_passed"
      : "no_exam";
    return {
      text: targetSavedText(book, round, date, null, skipped),
      action: null,
      planChanged: true,
      replanFailed: false,
    };
  }
  const tomorrow = addDays(today, 1);
  const line = result.tasks.find((t) =>
    t.book_id === book.id && t.task_date === tomorrow
  );
  return {
    text: targetSavedText(
      book,
      round,
      date,
      line ? { start_unit: line.start_unit, end_unit: line.end_unit } : null,
      null,
    ),
    action: null,
    planChanged: true,
    replanFailed: false,
  };
}

// 목표일 되묻기·확인을 코치 메시지에 붙일 action으로 바꾼다.
// 목록에 없는 교재는 교재 추가 되묻기로 넘기고 말한 회독·목표일을 들고 간다(회독을 말하지 않았으면 1회독)
function targetReplyAction(reply: TargetReply): ChatAction {
  switch (reply.kind) {
    case "ask":
      return { kind: "book_target", step: "ask", draft: reply.draft };
    case "confirm":
      return { kind: "book_target", step: "confirm", draft: reply.draft };
    case "to_book_add":
      return {
        kind: "book_add",
        step: "ask",
        draft: EMPTY_DRAFT,
        target: reply.target,
      };
  }
}

// 끝난 확인 문구. 칩이 도착 때 유효했으면(pending) 그 종류로 고르고,
// 처음부터 유효하지 않은 칩만 누른 메시지를 읽어 종류를 안다(정상 경로에는 조회를 더하지 않는다).
// 문구만 고르는 조회라 실패해도 요청을 실패시키지 않고 공통 문구로 답한다
async function expiredText(
  sb: SupabaseClient,
  pending: ConfirmAction | null,
  chipId: string | null,
): Promise<string> {
  if (pending) return expiredConfirmText(pending.kind);
  if (chipId === null) return expiredConfirmText(null);
  try {
    const action = await loadMessageAction(sb, chipId);
    return expiredConfirmText(action?.kind ?? null);
  } catch (e) {
    console.error(JSON.stringify({ call: "chip_kind", error: String(e) }));
    return expiredConfirmText(null);
  }
}

async function buildReply(p: {
  sb: SupabaseClient;
  content: string;
  analysis: Analysis;
  recorded: RecordedLog[];
  savedTime: { total: number; date: string } | null;
  studyTimeInvalid: boolean;
  savedTip: StudyTip | null;
  today: string;
  timezone: string;
  examDate: string | null;
  books: BookRef[];
  // 이번에 답하는 묶음의 메시지 id. 대화 이력에서 뺀다(content에 이미 들어 있다)
  bundleIds: string[];
  pending: BookAddAction | BookTargetAction | null;
  // 직전 코치 메시지가 물은 것
  asked: AskedAbout;
  timer: Timer;
}): Promise<ReplyPlan> {
  const { intent, subject, knowledge } = p.analysis;
  const hasLogs = p.recorded.length > 0;
  // 정해진 문구로 답할 때도 이번에 저장한 잘 맞은 방법은 알린다
  const withTip = (text: string): string =>
    p.savedTip ? `${text}\n${tipSavedReply(p.savedTip.subject)}` : text;
  const fixed = (
    text: string,
    action: ChatAction | null = null,
  ): ReplyPlan => ({
    kind: "text",
    reply: { text: withTip(text), action },
    path: "fixed",
  });

  // 순공시간을 저장하지 못한 메시지는 의도보다 먼저 다시 묻는다(기록이 있으면 답 끝에 붙인다).
  // 붙일 action은 studyTimeAskAction이 정한다(교재 초안은 칩 없이 이어 간다)
  if (!hasLogs && p.studyTimeInvalid) {
    return fixed(STUDY_TIME_ASK, studyTimeAskAction(p.pending));
  }
  if (intent === "usage") return fixed(USAGE_GUIDE);
  if (intent === "book_add") {
    // 받아 둔 초안에 이번 말을 합치고, 빠진 게 있으면 묻고 다 있으면 확인 칩을 띄운다.
    // 받아 둔 목표일(target)은 bookAddReply가 이어 간다
    const { text, action } = bookAddReply(
      p.pending?.kind === "book_add" ? p.pending : null,
      p.analysis.book,
      p.books,
    );
    return fixed(text, action);
  }
  if (intent === "book_target") {
    // target은 이 의도일 때만 읽는다(다른 의도로 잡힌 말에 섞여 있어도 저장하지 않는다).
    // 받아 둔 초안에 이번 말을 합치고, 빠진 게 있으면 묻고 다 있으면 확인 칩을 띄운다
    const draft = mergeTarget(
      p.pending?.kind === "book_target" ? p.pending.draft : EMPTY_TARGET_DRAFT,
      p.analysis.target,
    );
    const reply = planTargetReply(p.books, draft, p.today, p.examDate);
    return fixed(reply.text, targetReplyAction(reply));
  }
  // 순공시간과 함께 보낸 학습 기록은 학습 기록 답변으로
  const replyIntent = hasLogs && intent === "study_time" ? "study_log" : intent;
  // 공부를 마치려는 말이면 답(대체 답변 포함) 끝에 마무리 질문과 칩을 붙인다.
  // 기록이 있어도 순공시간을 다시 묻는 답(handleMessage가 끝에 붙인다)과
  // 직전에 순공시간을 물은 뒤의 답에는 붙이지 않는다
  const askWrapUp = isWrapUpNeeded({
    wrapUp: p.analysis.wrapUp,
    intent: replyIntent,
    studyTimeAsk: p.studyTimeInvalid,
    asked: p.asked,
  });
  const closing = (text: string): Reply =>
    askWrapUp
      ? { text: appendWrapUp(text), action: WRAP_UP_ACTION }
      : { text, action: null };

  if (!hasLogs && intent === "study_time" && p.savedTime) {
    return {
      kind: "text",
      reply: closing(
        withTip(studyTimeReply(p.savedTime.total, p.savedTime.date, p.today)),
      ),
      path: "fixed",
    };
  }

  // 저장은 끝났으므로 현황 조회가 실패해도 500 대신 대체 답변을 돌려준다.
  // 조회가 실패하면 처음에 읽은 교재만으로 대체 답변을 만든다
  const booksOnly: CoachContext = {
    today: p.today,
    examDate: p.examDate,
    books: p.books,
    todayTasks: [],
    recentLogs: [],
    mockExams: [],
  };
  try {
    const [loaded, history, known] = await Promise.all([
      loadCoachContext(p.sb, p.today, p.examDate),
      loadTodayHistory(p.sb, p.today, p.timezone, p.bundleIds),
      // 공부법을 읽지 못하면 지식 없이 답한다(대체 답변으로 가지 않는다)
      loadKnowledge(
        p.sb,
        knowledgeTopics(replyIntent, subject, knowledge),
        subject,
        loadsTips(replyIntent),
      ).catch((e) => {
        console.error(JSON.stringify({ call: "knowledge", error: String(e) }));
        return { sections: [], tips: [] };
      }),
    ]);
    p.timer.mark("context");
    const tips = withoutSavedTip(known.tips, p.savedTip);
    return {
      kind: "generate",
      plan: {
        params: {
          content: p.content,
          intent: replyIntent,
          ctx: loaded,
          history,
          knowledge: formatKnowledge(known.sections, tips),
          options: {
            savedStudyTime: p.savedTime
              ? savedStudyTimeLabel(
                p.savedTime.total,
                p.savedTime.date,
                p.today,
              )
              : null,
            hasKnowledge: known.sections.length > 0,
            hasTips: tips.length > 0,
            hardTimes: knowledge.includes("mental"),
            savedTip: p.savedTip,
            closingQuestion: askWrapUp,
          },
        },
        finish: (text) => closing(text),
        fallback: () =>
          closing(fallbackReply(p.recorded, loaded, p.savedTime, p.savedTip)),
      },
    };
  } catch (e) {
    p.timer.mark("context");
    console.error(JSON.stringify({ call: "reply", error: String(e) }));
    // 현황 조회가 실패해 대체 답변으로 갔어도 답변 GPT 경로로 센다
    return {
      kind: "text",
      reply: closing(
        fallbackReply(p.recorded, booksOnly, p.savedTime, p.savedTip),
      ),
      path: "reply",
    };
  }
}

function errorResponse(message: string): Response {
  return Response.json({ error: message }, { status: 500 });
}

/* 호출 (로그인한 사용자의 access token 필요):

  curl -i --location --request POST 'https://<project-ref>.supabase.co/functions/v1/chat' \
    --header 'Authorization: Bearer <access_token>' \
    --data '{"content":"보건행정 기본서 15~17강, 기출 20문제 중 5개 틀림"}'

  확인 칩: --data '{"choice":{"message_id":"<확인 메시지 id>","answer":"yes"}}'

*/
