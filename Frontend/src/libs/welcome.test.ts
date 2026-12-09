import { describe, expect, it } from 'vitest'
import { MIN_AMOUNT_NOTE, TIME_AVAILABLE_QUESTION, welcomeText } from './welcome.ts'

const TODAY = '2026-12-09'
const EXAM_DATE = '2027-03-20'

describe('하루 첫 메시지의 최소 분량 안내', () => {
  it('오늘 분량이 있으면 최소 분량 안내가 들어간다', () => {
    const { content, action } = welcomeText(TODAY, EXAM_DATE, true)
    expect(content).toContain(MIN_AMOUNT_NOTE)
    expect(action).toEqual({ kind: 'time_available_ask' })
  })

  it('오늘 분량이 없으면 안내를 넣지 않는다', () => {
    const { content, action } = welcomeText(TODAY, EXAM_DATE, false)
    expect(content).not.toContain(MIN_AMOUNT_NOTE)
    expect(content.endsWith(TIME_AVAILABLE_QUESTION)).toBe(true)
    expect(action).toEqual({ kind: 'time_available_ask' })
  })

  it('시험일이 없거나 지난 날에는 안내를 넣지 않는다', () => {
    expect(welcomeText(TODAY, null, true).content).not.toContain(MIN_AMOUNT_NOTE)
    expect(welcomeText(TODAY, '2026-12-01', true).content).not.toContain(MIN_AMOUNT_NOTE)
    // 시험 당일은 남은 날이 0이라 넣지 않는다
    expect(welcomeText(TODAY, TODAY, true).content).not.toContain(MIN_AMOUNT_NOTE)
  })

  it('공부 가능 시간 질문은 마지막 줄로 남는다', () => {
    const { content } = welcomeText(TODAY, EXAM_DATE, true)
    const paragraphs = content.split('\n\n')
    expect(paragraphs[paragraphs.length - 1]).toBe(TIME_AVAILABLE_QUESTION)
    // 응원 문구 뒤, 질문 앞
    expect(paragraphs[paragraphs.length - 2]).toBe(MIN_AMOUNT_NOTE)
  })
})
