import { FunctionsHttpError } from '@supabase/supabase-js'
import type { ChatAction, ChatMessage, ChatRequest, ChatResponse, StreamEvent } from '../interfaces/chat.ts'
import type { Json } from '../interfaces/database.ts'
import { parseStreamChunk } from '../libs/chatStream.ts'
import { dayRange, studyDayKey } from '../libs/date.ts'
import { emitPlanChanged } from '../libs/planEvents.ts'
import { functionHeaders, functionUrl, supabase } from '../libs/supabase.ts'
import { signOut } from './auth.ts'

// 채팅방은 하루 단위: 해당 날짜에 생성된 메시지만 가져온다
export async function fetchChatMessages(date: string): Promise<ChatMessage[]> {
  const [from, to] = dayRange(date)
  const { data, error } = await supabase
    .from('chat_messages')
    .select('id, role, content, subject, action, created_at')
    .gte('created_at', from)
    .lt('created_at', to)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true }) // created_at이 같을 때 순서를 고정한다
  if (error) throw error
  return data as ChatMessage[]
}

// 메시지가 있는 날짜 목록 (최신순)
// TODO: 메시지가 많아지면 날짜별 집계 뷰로 옮긴다
export async function fetchChatDates(): Promise<string[]> {
  const { data, error } = await supabase
    .from('chat_messages')
    .select('created_at')
    .order('created_at', { ascending: false })
  if (error) throw error
  return [...new Set((data as { created_at: string }[]).map((row) => studyDayKey(row.created_at)))]
}

// chat 함수가 400 invalid_content(빈 내용·1000자 초과)로 거절했을 때
export class InvalidContentError extends Error {
  constructor() {
    super('invalid_content')
    this.name = 'InvalidContentError'
  }
}

// 코치 답변을 받는 중 스트림이 done 없이 끊겼을 때(서버가 저장에 실패했거나 예외로 닫았다)
export class StreamInterruptedError extends Error {
  constructor() {
    super('답변을 받는 중 연결이 끊겼어요.')
    this.name = 'StreamInterruptedError'
  }
}

// 글 보내기. 답변 GPT가 필요한 경로는 NDJSON 스트림으로 오므로 invoke 대신 fetch로 부른다.
// 조각이 올 때마다 onDelta를 부르고, 저장이 끝난 done의 ChatResponse를 돌려준다(흘러나온 글과 다를 수 있어 이게 최종본이다).
// 그 밖의 경로는 지금처럼 application/json으로 ChatResponse가 한 번에 온다
export async function sendChatMessage(content: string, onDelta?: (text: string) => void): Promise<ChatResponse> {
  const body: ChatRequest = { content }
  const res = await fetch(functionUrl('chat'), {
    method: 'POST',
    headers: await functionHeaders(),
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    if (res.status === 401) await signOut().catch(() => {})
    if (res.status === 400) throw new InvalidContentError()
    throw new Error('답변을 받지 못했어요.')
  }
  const streaming = res.headers.get('content-type')?.includes('application/x-ndjson') ?? false
  const data = streaming ? await readStreamOrEmit(res, onDelta) : ((await res.json()) as ChatResponse | null)
  if (!data) throw new Error('답변을 받지 못했어요.')
  if (data.logged || data.planChanged) emitPlanChanged()
  return data
}

// 스트림이 끊겨도 서버는 학습 기록·순공시간을 저장했을 수 있다. 무엇이 저장됐는지 모르니 오늘의 분량을 항상 다시 불러오게 알린다
async function readStreamOrEmit(res: Response, onDelta?: (text: string) => void): Promise<ChatResponse> {
  try {
    return await readChatStream(res, onDelta)
  } catch (e) {
    if (e instanceof StreamInterruptedError) emitPlanChanged()
    throw e
  }
}

// 스트림을 줄 단위로 읽어 delta는 흘려보내고 done의 응답을 돌려준다.
// done 없이 끝나거나 done 전에 읽다가 끊기면 StreamInterruptedError다(서버는 화면이 끊겨도 답변을 저장하므로 화면은 다시 불러온다)
async function readChatStream(res: Response, onDelta?: (text: string) => void): Promise<ChatResponse> {
  if (!res.body) throw new StreamInterruptedError()
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let result: ChatResponse | null = null

  function handle(events: StreamEvent[]) {
    for (const event of events) {
      if (event.type === 'delta') onDelta?.(event.text)
      else result = event.response
    }
  }

  let failed = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      const parsed = parseStreamChunk(buffer, decoder.decode(value, { stream: true }))
      buffer = parsed.rest
      handle(parsed.events)
    }
    // 마지막 줄의 줄바꿈이 없을 수도 있으므로 남은 버퍼를 한 줄로 더 읽는다
    handle(parseStreamChunk(buffer, '\n').events)
  } catch {
    // 로그는 훅이 '채팅 전송 실패'로 남기므로 여기서는 남기지 않는다.
    // done을 이미 받았으면 저장이 끝난 것이니 그 응답을 쓴다(아래에서 돌려준다)
    failed = true
    if (!result) throw new StreamInterruptedError()
  } finally {
    // 읽다가 실패했거나 done을 받지 못했으면 연결을 닫는다. 이미 닫혔거나 오류 난 스트림의 취소 실패는 무시한다
    if (failed || !result) void reader.cancel().catch(() => {})
    reader.releaseLock()
  }

  if (!result) throw new StreamInterruptedError()
  return result
}

// 확인 메시지의 응/아니 칩 답
export async function sendChatChoice(messageId: string, answer: 'yes' | 'no'): Promise<ChatResponse> {
  return invokeChat({ choice: { message_id: messageId, answer } })
}

// 하루 첫 메시지 저장. DB 함수가 사용자별 잠금 안에서 그날 메시지가 없을 때만 넣고 id를 돌려준다
// 이미 있으면(다른 탭이 먼저 넣음) null
export async function insertFirstMessage(
  date: string,
  content: string,
  action: ChatAction | null,
): Promise<string | null> {
  const [from, to] = dayRange(date)
  const { data, error } = await supabase.rpc('insert_first_message', {
    p_from: from,
    p_to: to,
    p_content: content,
    p_action: action as Json,
  })
  if (error) throw error
  return data ?? null // 생성된 타입은 string이지만 이미 있으면 null이 온다
}

// 진도·학습 기록이 저장됐거나(logged) 계획이 바뀌었으면(planChanged) 오늘의 분량을 다시 불러오게 알린다
// 401(로그인 만료)이면 로그아웃해서 세션 가드가 /login으로 보내게 한다
// 로그아웃이 실패해도 원래 오류를 던진다
async function invokeChat(body: ChatRequest): Promise<ChatResponse> {
  const { data, error } = await supabase.functions.invoke<ChatResponse>('chat', { body })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const status = (error.context as Response).status
      if (status === 401) await signOut().catch(() => {})
      if (status === 400) throw new InvalidContentError()
    }
    throw error
  }
  if (!data) throw new Error('답변을 받지 못했어요.')
  if (data.logged || data.planChanged) emitPlanChanged()
  return data
}
