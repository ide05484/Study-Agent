import { describe, expect, it } from 'vitest'
import type { ChatAction, ChatMessage } from '../interfaces/chat.ts'
import { isConfirmChipShown } from './chatAction.ts'

function message(action: ChatAction | null, role: ChatMessage['role'] = 'assistant'): ChatMessage {
  return { id: 'm1', role, content: '확인', subject: null, action, created_at: '2026-12-09T00:00:00Z' }
}

const draft = { book_id: 'b1', title: '보건행정 기본서', total_units: 60, round: 1, date: '2026-12-31' }

describe('응/아니 칩 보이기', () => {
  it('book_target confirm이면 칩을 보인다', () => {
    const m = message({ kind: 'book_target', step: 'confirm', draft })
    expect(isConfirmChipShown(m, true, false)).toBe(true)
  })

  it('book_target ask·edit이면 칩을 숨긴다', () => {
    for (const step of ['ask', 'edit'] as const) {
      expect(isConfirmChipShown(message({ kind: 'book_target', step, draft }), true, false)).toBe(false)
    }
  })

  it('마지막 코치 메시지가 아니거나 읽기 전용이면 숨긴다', () => {
    const m = message({ kind: 'book_target', step: 'confirm', draft })
    expect(isConfirmChipShown(m, false, false)).toBe(false)
    expect(isConfirmChipShown(m, true, true)).toBe(false)
  })

  it('기존 확인 칩은 그대로 보인다', () => {
    expect(isConfirmChipShown(message({ kind: 'wrap_up', step: 'confirm' }), true, false)).toBe(true)
    expect(isConfirmChipShown(message({ kind: 'study_time_ask' }), true, false)).toBe(false)
    expect(isConfirmChipShown(message(null), true, false)).toBe(false)
  })
})
