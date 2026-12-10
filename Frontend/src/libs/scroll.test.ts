import { describe, expect, it } from 'vitest'
import { isNearBottom } from './scroll.ts'

describe('맨 아래 근처인지', () => {
  it('맨 아래에 있으면 참이다', () => {
    expect(isNearBottom({ scrollTop: 600, clientHeight: 400, scrollHeight: 1000 })).toBe(true)
  })

  it('맨 아래에서 조금(80px 안) 떨어져 있어도 참이다', () => {
    expect(isNearBottom({ scrollTop: 520, clientHeight: 400, scrollHeight: 1000 })).toBe(true)
  })

  it('위로 올려 읽는 중이면 거짓이다', () => {
    expect(isNearBottom({ scrollTop: 300, clientHeight: 400, scrollHeight: 1000 })).toBe(false)
  })

  it('내용이 화면보다 짧으면 참이다', () => {
    expect(isNearBottom({ scrollTop: 0, clientHeight: 400, scrollHeight: 300 })).toBe(true)
  })
})
