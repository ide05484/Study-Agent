import { describe, expect, it } from 'vitest'
import { dayRange, studyDayKey } from './date.ts'

// 공부 하루는 새벽 2시에 시작한다(SERVICE_FLOW "하루 경계: 새벽 2시").
// 자정~1시 59분의 기록·체크·대화는 전날 것이다
describe('공부 날짜', () => {
  it('새벽 1시 59분 59초까지는 전날', () => {
    expect(studyDayKey('2026-11-14T01:59:59+09:00')).toBe('2026-11-13')
  })

  it('새벽 2시 정각부터 그날', () => {
    expect(studyDayKey('2026-11-14T02:00:00+09:00')).toBe('2026-11-14')
  })

  it('채팅방 하루는 새벽 2시 ~ 다음 날 새벽 2시', () => {
    expect(dayRange('2026-11-14')).toEqual(['2026-11-14T02:00:00+09:00', '2026-11-15T02:00:00+09:00'])
  })
})
