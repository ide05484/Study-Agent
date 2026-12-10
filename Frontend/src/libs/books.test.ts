import { describe, expect, it } from 'vitest'
import { rangeLabel, withUnit } from './books.ts'

// Backend `_shared/units.ts`에 같은 함수가 있다. 문구가 어긋나면 양쪽을 함께 고친다
describe('단위 표기', () => {
  it('개수에는 단위를 그대로 붙인다', () => {
    expect(withUnit('day', 60)).toBe('Day 60')
    expect(withUnit('chapter', 3)).toBe('3챕터')
    expect(withUnit('session', 1)).toBe('1회')
  })

  it('위치는 개수와 헷갈리지 않게 회차로 적는다', () => {
    expect(rangeLabel('day', 3, 4)).toBe('Day 3–4')
    expect(rangeLabel('chapter', 3, 3)).toBe('3챕터')
    expect(rangeLabel('session', 9, 9)).toBe('9회차')
    expect(rangeLabel('session', 12, 14)).toBe('12–14회차')
  })

  it('하루 1회(개수)와 9회차(위치)가 다른 문구로 보인다', () => {
    expect(withUnit('session', 1)).not.toBe(rangeLabel('session', 9, 9))
  })
})
