import { describe, expect, it } from 'vitest'
import type { ChatResponse } from '../interfaces/chat.ts'
import { addDelta, parseStreamChunk, visibleStreamText } from './chatStream.ts'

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

  it('가장 최근에 글을 받은 seq의 글을 보인다', () => {
    let buffers = new Map<number, string>()
    buffers = addDelta(buffers, 2, '둘째')
    buffers = addDelta(buffers, 1, '첫째')
    expect(visibleStreamText(buffers)).toBe('첫째')
    buffers = addDelta(buffers, 2, ' 요청')
    expect(visibleStreamText(buffers)).toBe('둘째 요청')
  })

  it('쌓인 글이 없으면 빈 글이다', () => {
    expect(visibleStreamText(new Map())).toBe('')
  })

  it('한 seq가 끝나 맵에서 지워지면 남은 seq의 글을 보인다', () => {
    let buffers = new Map<number, string>()
    buffers = addDelta(buffers, 1, '첫째')
    buffers = addDelta(buffers, 2, '둘째')
    buffers.delete(2)
    expect(visibleStreamText(buffers)).toBe('첫째')
  })
})
