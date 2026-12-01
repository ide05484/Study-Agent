import type { ChatMessage, ChatResponse, StreamEvent } from '../interfaces/chat.ts'

// 코치 답변 NDJSON 스트림을 읽고 끊김을 복구하는 순수 로직. 네트워크·Supabase는 api/chat.ts가 맡는다

// 아직 덜 온 줄(buffer)에 새 청크를 이어 붙여 줄 단위로 끊는다.
// 마지막 줄바꿈 뒤에 남은 글은 rest로 돌려주고 다음 청크와 함께 다시 읽는다
export function parseStreamChunk(buffer: string, chunk: string): { events: StreamEvent[]; rest: string } {
  const lines = (buffer + chunk).split('\n')
  const rest = lines.pop() ?? ''
  const events: StreamEvent[] = []
  for (const line of lines) {
    const event = toEvent(line)
    if (event) events.push(event)
  }
  return { events, rest }
}

// 줄 하나를 이벤트로 바꾼다. 빈 줄과 모양이 맞지 않는 줄은 null
function toEvent(line: string): StreamEvent | null {
  const trimmed = line.trim()
  if (!trimmed) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const event = parsed as { type?: unknown; text?: unknown; response?: unknown }
  if (event.type === 'delta' && typeof event.text === 'string') return { type: 'delta', text: event.text }
  if (event.type === 'done' && typeof event.response === 'object' && event.response !== null) {
    return { type: 'done', response: event.response as ChatResponse }
  }
  return null
}

// 요청 순번(seq)별로 받은 글을 쌓는다
export function addDelta(buffers: Map<number, string>, seq: number, text: string): Map<number, string> {
  const next = new Map(buffers)
  next.set(seq, (next.get(seq) ?? '') + text)
  return next
}

// 대기 말풍선에 보일 글: 글이 있는 seq 중 가장 큰 seq의 글. 쌓인 글이 없으면 빈 글
// 서버는 가장 새 요청에만 답하므로 조각이 오는 순서와 상관없이 새 요청의 글을 보인다(두 답변이 번갈아 와도 튀지 않게)
export function visibleStreamText(buffers: Map<number, string>): string {
  let maxSeq = -Infinity
  let text = ''
  for (const [seq, value] of buffers) {
    if (value && seq > maxSeq) {
      maxSeq = seq
      text = value
    }
  }
  return text
}

// 끊김 뒤 다시 불러온 대화(history)에서 보낸 글(content) 뒤에 코치 답이 있는지.
// 서버는 글을 trim해 저장한다. 같은 글이 여럿이면 마지막 것 뒤를 보고, 보낸 글을 찾지 못하면 답이 없는 것으로 본다
// (마지막 메시지만 보면 복구 중 새로 보낸 글 때문에 답이 있어도 없다고 판정한다)
export function hasReplyAfter(history: ChatMessage[], content: string): boolean {
  const text = content.trim()
  const index = history.findLastIndex((m) => m.role === 'user' && m.content === text)
  return index >= 0 && history.slice(index + 1).some((m) => m.role === 'assistant')
}
