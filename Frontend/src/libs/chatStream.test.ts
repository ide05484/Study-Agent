import { describe, expect, it } from 'vitest'
import type { ChatMessage, ChatResponse } from '../interfaces/chat.ts'
import { addDelta, hasReplyAfter, mergeReloaded, parseStreamChunk, visibleStreamText } from './chatStream.ts'

const response: ChatResponse = {
  messages: [],
  logged: false,
  planChanged: false,
  replanFailed: false,
  superseded: false,
}

describe('스트림 줄 자르기', () => {
  it('한 청크에 여러 줄이 오면 모두 이벤트로 만든다', () => {
    const chunk = '{"type":"delta","text":"오늘 "}\n{"type":"delta","text":"잘했어요"}\n'
    expect(parseStreamChunk('', chunk)).toEqual({
      events: [
        { type: 'delta', text: '오늘 ' },
        { type: 'delta', text: '잘했어요' },
      ],
      rest: '',
    })
  })

  it('줄 중간에서 잘린 청크는 rest로 남기고 다음 청크에 이어 붙인다', () => {
    const first = parseStreamChunk('', '{"type":"delta","text":"오늘 "}\n{"type":"delta","te')
    expect(first.events).toEqual([{ type: 'delta', text: '오늘 ' }])
    expect(first.rest).toBe('{"type":"delta","te')

    const second = parseStreamChunk(
      first.rest,
      'xt":"잘했어요"}\n{"type":"done","response":' + JSON.stringify(response) + '}\n',
    )
    expect(second.events).toEqual([
      { type: 'delta', text: '잘했어요' },
      { type: 'done', response },
    ])
    expect(second.rest).toBe('')
  })

  it('빈 줄과 깨진 줄은 건너뛴다', () => {
    const chunk = '\n{"type":"delta"\n{"type":"nope"}\n{"type":"delta","text":1}\n{"type":"delta","text":"좋아요"}\n'
    expect(parseStreamChunk('', chunk)).toEqual({
      events: [{ type: 'delta', text: '좋아요' }],
      rest: '',
    })
  })
})

describe('요청별 글 쌓기', () => {
  it('seq별로 따로 쌓는다', () => {
    let buffers = new Map<number, string>()
    buffers = addDelta(buffers, 1, '첫 ')
    buffers = addDelta(buffers, 2, '둘째 ')
    buffers = addDelta(buffers, 1, '요청')
    buffers = addDelta(buffers, 2, '요청')
    expect(buffers.get(1)).toBe('첫 요청')
    expect(buffers.get(2)).toBe('둘째 요청')
  })

  // 서버는 가장 새 요청에만 답하므로 진행 중인 seq 중 가장 큰 요청의 글을 보인다(조각이 오는 순서와 상관없다)
  it('seq 1이 나중에 조각을 받아도 seq 2의 글을 보인다', () => {
    let buffers = new Map<number, string>()
    buffers = addDelta(buffers, 2, '둘째')
    buffers = addDelta(buffers, 1, '첫째')
    expect(visibleStreamText(buffers, [1, 2])).toBe('둘째')
    buffers = addDelta(buffers, 2, ' 요청')
    buffers = addDelta(buffers, 1, ' 요청')
    expect(visibleStreamText(buffers, [1, 2])).toBe('둘째 요청')
  })

  it('seq 1이 흐르는 중 seq 2를 보내 아직 글이 없으면 빈 글이다(seq 1의 글을 보이지 않는다)', () => {
    const buffers = addDelta(new Map(), 1, '첫째')
    expect(visibleStreamText(buffers, [1, 2])).toBe('')
  })

  it('진행 중인 요청이 없으면 빈 글이다', () => {
    expect(visibleStreamText(new Map(), [])).toBe('')
    expect(visibleStreamText(addDelta(new Map(), 1, '첫째'), [])).toBe('')
  })

  it('seq 2가 끝나면 seq 1의 글을 보인다', () => {
    let buffers = new Map<number, string>()
    buffers = addDelta(buffers, 1, '첫째')
    buffers = addDelta(buffers, 2, '둘째')
    expect(visibleStreamText(buffers, new Set([1, 2]))).toBe('둘째')
    expect(visibleStreamText(buffers, new Set([1]))).toBe('첫째')
  })
})

describe('끊김 뒤 다시 불러온 대화 합치기', () => {
  it('다시 불러오는 동안 다른 요청의 done으로 붙은 저장된 답을 남긴다', () => {
    const history = [message('a', 'user', 'A'), message('b', 'user', 'B')]
    const current = [message('b', 'user', 'B'), message('b2', 'assistant', 'B 답'), message('pending-1', 'user', 'A')]
    expect(mergeReloaded(history, current, new Set()).map((m) => m.id)).toEqual(['a', 'b', 'b2'])
  })

  it('다시 불러오는 동안 보낸 진행 중인 글은 남기고, 끝난 요청의 임시 말풍선과 대기 말풍선은 버린다', () => {
    const history = [message('a', 'user', 'A')]
    const current = [
      message('pending-1', 'user', 'A'),
      message('pending-2', 'user', 'C'),
      message('pending-reply', 'assistant', '답변을 쓰고 있어요…'),
    ]
    expect(mergeReloaded(history, current, new Set(['pending-2'])).map((m) => m.id)).toEqual(['a', 'pending-2'])
  })

  it('양쪽에 있는 저장된 메시지는 다시 불러온 것 하나만 둔다', () => {
    const history = [message('a', 'user', 'A'), message('a2', 'assistant', 'A 답')]
    const current = [message('a', 'user', 'A'), message('a2', 'assistant', '흘러나온 글')]
    expect(mergeReloaded(history, current, new Set())).toEqual(history)
  })
})

function message(id: string, role: ChatMessage['role'], content: string): ChatMessage {
  return { id, role, content, subject: null, action: null, created_at: '2026-12-01T03:00:00Z' }
}

describe('끊김 복구 뒤 답 저장 판정', () => {
  it('보낸 글 뒤에 코치 답이 있으면 참이다', () => {
    const history = [message('1', 'user', '영어 2시간 했어요'), message('2', 'assistant', '잘했어요')]
    expect(hasReplyAfter(history, ' 영어 2시간 했어요 ')).toBe(true)
  })

  it('복구 중 새 글을 보내 마지막이 사용자 글이어도 보낸 글 뒤에 답이 있으면 참이다', () => {
    const history = [
      message('1', 'user', '영어 2시간 했어요'),
      message('2', 'assistant', '잘했어요'),
      message('3', 'user', '내일은 뭐 해요?'),
    ]
    expect(hasReplyAfter(history, '영어 2시간 했어요')).toBe(true)
  })

  it('보낸 글 앞에만 코치 답이 있으면 거짓이다', () => {
    const history = [message('0', 'assistant', '오늘도 힘내요'), message('1', 'user', '영어 2시간 했어요')]
    expect(hasReplyAfter(history, '영어 2시간 했어요')).toBe(false)
  })

  it('보낸 글을 찾지 못하면 거짓이다', () => {
    const history = [message('1', 'user', '다른 글'), message('2', 'assistant', '잘했어요')]
    expect(hasReplyAfter(history, '영어 2시간 했어요')).toBe(false)
  })

  it('같은 글이 여럿이면 마지막 글 뒤를 본다', () => {
    const history = [
      message('1', 'user', '했어요'),
      message('2', 'assistant', '잘했어요'),
      message('3', 'user', '했어요'),
    ]
    expect(hasReplyAfter(history, '했어요')).toBe(false)
  })
})
