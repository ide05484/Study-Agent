import type { BookUnit } from './study.ts'
import type { Subject } from './subject.ts'

export type ChatRole = 'user' | 'assistant'

// 채팅으로 교재를 추가하는 중의 초안. 아직 못 정한 항목은 null (백엔드 chat/bookDraft.ts와 같은 모양)
export interface BookDraft {
  subject: Subject | null
  title: string | null
  unit: BookUnit | null
  total_units: number | null
  target_rounds: number
}

// 교재를 추가하면서 함께 정한 회독 목표일 (백엔드 chat/bookDraft.ts의 BookAddTarget과 같은 모양).
// round가 null이면 회독을 말하지 않은 것이라 1회독 목표일로 본다
export interface BookAddTarget {
  round: number | null
  date: string
}

// 코치 메시지에 붙는 다음 동작. confirm이면 응/아니 칩을 보인다
export interface BookAddAction {
  kind: 'book_add'
  step: 'ask' | 'confirm' | 'edit'
  draft: BookDraft
  target?: BookAddTarget | null
}

// 채팅으로 교재의 회독 목표일을 정하는 중의 초안. 아직 못 정한 항목은 null (백엔드 chat/bookTarget.ts와 같은 모양)
export interface BookTargetDraft {
  book_id: string | null
  title: string | null
  total_units: number | null
  round: number | null
  // YYYY-MM-DD
  date: string | null
}

// 교재 회독 목표일 정하기. confirm이면 응/아니 칩을 보인다
export interface BookTargetAction {
  kind: 'book_target'
  step: 'ask' | 'confirm' | 'edit'
  draft: BookTargetDraft
}

// 공부 마무리 확인(응/아니 칩)
export interface WrapUpAction {
  kind: 'wrap_up'
  step: 'confirm'
}

// 순공시간을 되묻는 메시지
export interface StudyTimeAskAction {
  kind: 'study_time_ask'
}

// 오늘 쓸 수 있는 시간을 되묻는 메시지
export interface TimeAvailableAskAction {
  kind: 'time_available_ask'
}

// 백엔드 chat/actions.ts의 ChatAction과 같은 모양
export type ChatAction = BookAddAction | BookTargetAction | WrapUpAction | StudyTimeAskAction | TimeAvailableAskAction

export interface ChatMessage {
  id: string
  role: ChatRole
  content: string
  subject: Subject | null
  action: ChatAction | null
  created_at: string
}

// Edge Function `chat` 요청/응답 계약 (하루 첫 메시지는 함수를 거치지 않고 화면이 DB 함수로 저장한다)
export type ChatRequest = { content: string } | { choice: { message_id: string; answer: 'yes' | 'no' } }

export interface ChatResponse {
  // 저장된 사용자 메시지 + 코치 답변. 밀림(superseded)이면 사용자 메시지만
  messages: ChatMessage[]
  // 진도·학습 기록을 저장했으면 true (오늘의 분량을 다시 불러온다)
  logged: boolean
  // 교재 추가로 계획이 다시 나뉘었으면 true (오늘의 분량을 다시 불러온다)
  planChanged: boolean
  // 교재 추가 뒤 계획을 다시 나누지 못했으면 true (프런트가 재분배를 한 번 부른다)
  replanFailed: boolean
  // 더 새 글이 있어 이 요청의 답변을 건너뛰었으면 true
  superseded: boolean
}

// 답변 GPT가 필요한 경로의 응답은 NDJSON 스트림으로 온다
// (`Content-Type: application/x-ndjson`, 줄마다 JSON 하나가 이 타입이다).
// delta는 GPT가 새로 만든 글 조각이고, done은 저장이 끝난 ChatResponse다.
// done 없이 스트림이 끝나면 실패다(저장에 실패한 경우).
// 그 밖의 경로(칩·사용법·교재 추가·순공시간만·하루 상한·정해진 문구)는 `application/json`으로 ChatResponse가 한 번에 온다.
// 백엔드 chat/stream.ts의 `StreamEvent`와 같은 모양이다
export type StreamEvent = { type: 'delta'; text: string } | { type: 'done'; response: ChatResponse }
