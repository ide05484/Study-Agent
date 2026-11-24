import type { ChatResponse, StreamEvent } from '../interfaces/chat.ts'

// 코치 답변 NDJSON 스트림을 읽는 순수 로직. 네트워크·Supabase는 api/chat.ts가 맡는다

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

// 요청 순번(seq)별로 받은 글을 쌓는다. 방금 글을 받은 seq를 맨 뒤로 옮겨 둔다(visibleStreamText가 그 글을 보인다)
export function addDelta(buffers: Map<number, string>, seq: number, text: string): Map<number, string> {
  const next = new Map(buffers)
  const current = next.get(seq) ?? ''
  next.delete(seq)
  next.set(seq, current + text)
  return next
}

// 대기 말풍선에 보일 글: 가장 최근에 글을 받은 seq의 글. 쌓인 글이 없으면 빈 글
export function visibleStreamText(buffers: Map<number, string>): string {
  let text = ''
  for (const value of buffers.values()) text = value
  return text
}
