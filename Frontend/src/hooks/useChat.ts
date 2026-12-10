import { useCallback, useEffect, useRef, useState } from 'react'
import {
  fetchChatDates,
  fetchChatMessages,
  insertFirstMessage,
  InvalidContentError,
  sendChatChoice,
  sendChatMessage,
  StreamInterruptedError,
} from '../api/chat.ts'
import { regeneratePlan } from '../api/plan.ts'
import { fetchProfile } from '../api/profile.ts'
import { fetchDailyTasks } from '../api/study.ts'
import type { ChatMessage, ChatResponse } from '../interfaces/chat.ts'
import { addDelta, hasReplyAfter, mergeReloaded, pendingUserId, visibleStreamText } from '../libs/chatStream.ts'
import { todayKey } from '../libs/date.ts'
import { toErrorMessage } from '../libs/errors.ts'
import { welcomeText } from '../libs/welcome.ts'

// 답변 대기 말풍선. 진행 중인 요청이 몇 개든 목록 맨 끝에 하나만 둔다
// pending- 접두사는 libs/chatStream.ts의 임시 말풍선 규칙이다(끊김 복구 합치기에서 버린다)
export const PENDING_REPLY_ID = 'pending-reply'
// 저장 전 하루 첫 메시지
const LOCAL_WELCOME_ID = 'welcome-local'
const PENDING_REPLY = '답변을 쓰고 있어요…'
const SEND_ERROR = '메시지를 보내지 못했어요. 잠시 후 다시 보내주세요.'
const INVALID_CONTENT_ERROR = '메시지를 보내지 못했어요. 1000자 안으로 적어 다시 보내 주세요.'
const STREAM_LOST_ERROR = '답변을 불러오지 못했어요. 잠시 후 채팅을 다시 열어 주세요.'
// 끊김 직후 다시 불러온 대화에 답이 없을 때 한 번 더 불러오기까지 기다리는 시간(ms)
const RELOAD_RETRY_MS = 4000

export interface ChatState {
  messages: ChatMessage[]
  // 처음 메시지 조회가 끝남(실패 포함)
  loaded: boolean
  // 하루 첫 메시지를 저장하는 중
  opening: boolean
  // 답을 기다리는 요청이 하나라도 있음
  sending: boolean
  error: string | null
  send: (content: string) => Promise<boolean>
  choose: (messageId: string, answer: 'yes' | 'no') => Promise<boolean>
}

// date 날짜의 채팅방 메시지. 날짜가 바뀌면 호출하는 쪽에서 key로 다시 마운트한다
// 오늘 채팅방(readOnly가 아님)이 비어 있으면 하루 첫 메시지를 바로 보이고 DB에 저장한다
export function useChat(date: string, readOnly: boolean): ChatState {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loaded, setLoaded] = useState(false)
  const [opening, setOpening] = useState(false)
  const [inFlight, setInFlight] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const seqRef = useRef(0)
  // 답을 기다리는 요청의 순번. 늦게 온 응답이 최신 진행 상태를 읽도록 ref에 둔다(상태는 화면용 개수)
  const inFlightRef = useRef(new Set<number>())
  // 요청 순번별로 흘러나온 코치 답변 조각. 대기 말풍선에 보일 글을 고르는 데만 쓴다
  const streamRef = useRef(new Map<number, string>())
  // 대기 말풍선 글 갱신을 예약한 프레임. 조각은 네트워크 청크마다 오므로 한 프레임에 한 번만 그린다
  const frameRef = useRef<number | null>(null)
  // 끊김 뒤 다시 불러오기를 한 번 더 하려고 걸어 둔 예약
  const retryTimersRef = useRef(new Set<ReturnType<typeof setTimeout>>())

  const cancelFrame = useCallback(() => {
    if (frameRef.current === null) return
    cancelAnimationFrame(frameRef.current)
    frameRef.current = null
  }, [])

  // 언마운트하면 예약한 갱신과 다시 불러오기를 취소한다(기다리던 끊김 복구는 이어지지 않는다)
  useEffect(() => {
    const retryTimers = retryTimersRef.current
    return () => {
      cancelFrame()
      for (const timer of retryTimers) clearTimeout(timer)
      retryTimers.clear()
    }
  }, [cancelFrame])

  useEffect(() => {
    let ignore = false
    // 오늘 채팅방이면 첫 메시지에 쓸 시험일과 오늘 분량 여부를 메시지와 함께 읽는다. 프로필을 못 읽으면 첫 메시지 없이 고정 문구다
    const profile = readOnly ? Promise.resolve(null) : fetchProfile().catch(() => null)
    // 오늘 분량을 못 읽으면 없는 것으로 보고 안내만 뺀다(첫 메시지는 막지 않는다)
    const hasTasksToday = readOnly
      ? Promise.resolve(false)
      : fetchDailyTasks(date, date).then(
          (tasks) => tasks.length > 0,
          () => false,
        )
    Promise.all([fetchChatMessages(date), profile, hasTasksToday])
      .then(([history, me, hasTasks]) => {
        if (ignore) return
        // 메시지가 이미 있는 날에는 첫 메시지를 만들지 않는다
        if (readOnly || history.length > 0 || !me) {
          setMessages(history)
          setLoaded(true)
          return
        }
        // 첫 메시지는 바로 보이고, 저장은 뒤에서 한다. 저장이 끝날 때까지만 보내기를 막는다(첫 메시지가 사용자 글보다 앞에 오게)
        const { content, action } = welcomeText(date, me.exam_date, hasTasks)
        const first: ChatMessage = {
          id: LOCAL_WELCOME_ID,
          role: 'assistant',
          content,
          subject: null,
          action,
          created_at: new Date().toISOString(),
        }
        setMessages([first])
        setLoaded(true)
        setOpening(true)
        insertFirstMessage(date, content, action)
          .then(async (id) => {
            // null이면 다른 탭이 먼저 넣은 것이라 저장된 대화로 바꾼다
            const next = id ? [{ ...first, id }] : await fetchChatMessages(date)
            if (!ignore) setMessages(next)
          })
          .catch((e: unknown) => {
            // 저장하지 못한 첫 메시지는 내리고 고정 문구를 보여 준다
            console.error('첫 메시지 저장 실패', e)
            if (!ignore) setMessages([])
          })
          .finally(() => {
            if (!ignore) setOpening(false)
          })
      })
      .catch((e: unknown) => {
        if (ignore) return
        setError(toErrorMessage(e))
        setLoaded(true)
      })
    return () => {
      ignore = true
    }
  }, [date, readOnly])

  // 임시 말풍선을 보이고 request를 보낸다. 성공 여부를 돌려준다. 답을 기다리는 동안에도 또 보낼 수 있다
  // 응답이 오면 임시 말풍선을 저장된 메시지로 제자리에서 바꾸고, 실패하면 그 말풍선만 지우고 error를 보인다
  // request가 받는 onDelta로 코치 답변 조각이 오면 대기 말풍선에 쓰는 대로 보인다
  const deliver = useCallback(
    async (content: string, request: (onDelta: (text: string) => void) => Promise<ChatResponse>): Promise<boolean> => {
      seqRef.current += 1
      const seq = seqRef.current
      const pendingId = pendingUserId(seq)
      const created_at = new Date().toISOString()
      const pendingUser: ChatMessage = { id: pendingId, role: 'user', content, subject: null, action: null, created_at }
      const pendingReply: ChatMessage = {
        id: PENDING_REPLY_ID,
        role: 'assistant',
        content: PENDING_REPLY,
        subject: null,
        action: null,
        created_at,
      }
      const inFlightSeqs = inFlightRef.current
      inFlightSeqs.add(seq)
      setInFlight(inFlightSeqs.size)
      setError(null)
      setMessages((prev) => [...prev.filter((m) => m.id !== PENDING_REPLY_ID), pendingUser, pendingReply])

      // 대기 말풍선에 보일 글: 진행 중인 가장 새 요청의 글, 아직 글이 없으면 대기 문구
      function pendingText(): string {
        return visibleStreamText(streamRef.current, inFlightSeqs) || PENDING_REPLY
      }

      // 이 요청이 끝난 뒤 대기 말풍선을 지울 차례인지(남은 요청이 없거나, 코치 답이 왔고 이보다 새 요청이 진행 중이 아니면).
      // 서버는 가장 새 요청에만 답한다. 기다리는 사이 다른 요청이 오가므로 목록을 바꾸는 그때의 진행 상태로 판단한다
      function isReplyDone(answered: boolean): boolean {
        return inFlightSeqs.size === 0 || (answered && ![...inFlightSeqs].some((s) => s > seq))
      }

      // 대기 말풍선 글을 지금 진행 상태로 바로 다시 그린다
      function redrawPending(m: ChatMessage): ChatMessage {
        return m.id === PENDING_REPLY_ID ? { ...m, content: pendingText() } : m
      }

      // 이 요청의 조각을 쌓고, 다음 프레임에 대기 말풍선 글을 바꾼다(여러 요청이 겹치면 진행 중인 가장 새 요청의 글이다)
      function appendDelta(text: string) {
        streamRef.current = addDelta(streamRef.current, seq, text)
        if (frameRef.current !== null) return
        frameRef.current = requestAnimationFrame(() => {
          frameRef.current = null
          setMessages((prev) => prev.map(redrawPending))
        })
      }

      // 이 요청이 쌓아 둔 조각을 지운다
      function dropBuffer() {
        const buffers = new Map(streamRef.current)
        buffers.delete(seq)
        streamRef.current = buffers
      }

      // 이 요청이 끝났으니 진행 상태와 쌓아 둔 조각을 지운다.
      // 예약한 프레임은 취소한다. 남은 요청의 글은 호출하는 쪽이 바로 그리고, 다음 조각이 오면 다시 예약된다
      function finish() {
        cancelFrame()
        inFlightSeqs.delete(seq)
        setInFlight(inFlightSeqs.size)
        dropBuffer()
      }

      // 임시 사용자 말풍선을 저장된 메시지로 바꾼다. 뒤늦게 온 밀린 응답은 대기 말풍선을 다시 만들지 않는다
      function settle(replacement: ChatMessage[]) {
        finish()
        const answered = replacement.some((m) => m.role === 'assistant')
        setMessages((prev) => {
          // 끊김 복구가 다시 불러온 목록에 이미 있는 메시지는 빼서 key가 겹치지 않게 한다
          const shown = new Set(prev.filter((m) => m.id !== pendingId).map((m) => m.id))
          const fresh = replacement.filter((m) => !shown.has(m.id))
          // 남은 요청의 글로 되돌린다(이 요청이 쓰던 글을 그대로 두지 않는다)
          const next = prev.flatMap((m) => (m.id === pendingId ? fresh : [redrawPending(m)]))
          // 끊김 복구가 목록을 다시 불러와 이 요청의 임시 말풍선이 없으면 끝에 더한다
          if (!prev.some((m) => m.id === pendingId)) next.push(...fresh)
          return isReplyDone(answered) ? next.filter((m) => m.id !== PENDING_REPLY_ID) : next
        })
      }

      // 그날 대화를 다시 불러온다. 실패하면 null
      async function reload(): Promise<ChatMessage[] | null> {
        return fetchChatMessages(date).catch((e: unknown) => {
          console.error('채팅 다시 불러오기 실패', e)
          return null
        })
      }

      // 한 번 더 불러오기 전에 기다린다. 언마운트로 예약이 취소되면 끝나지 않는다
      function waitRetry(): Promise<void> {
        const retryTimers = retryTimersRef.current
        return new Promise((resolve) => {
          const timer = setTimeout(() => {
            retryTimers.delete(timer)
            resolve()
          }, RELOAD_RETRY_MS)
          retryTimers.add(timer)
        })
      }

      // 스트림이 끊긴 경우. 서버는 화면이 끊겨도 답변을 끝까지 받아 저장하므로 흘러나온 글을 살리지 않고 그날 대화를 다시 불러온다.
      // 서버는 끊긴 뒤에도 몇 초 더 답을 받아 저장하므로, 답이 아직 없으면 잠시 뒤 한 번 더 불러온다.
      // 그동안 이 요청은 진행 중으로 두어 대기 말풍선(대기 문구)을 남긴다
      async function recover() {
        cancelFrame()
        dropBuffer()
        setMessages((prev) => prev.map(redrawPending))
        let history = await reload()
        if (history === null || !hasReplyAfter(history, content)) {
          await waitRetry()
          history = (await reload()) ?? history
        }
        finish()
        const reloaded = history
        setMessages((prev) => {
          // 기다리는 사이 다른 요청의 답이 붙었거나 새 글을 보냈을 수 있어 다시 불러온 목록으로 통째로 덮지 않는다
          const live = new Set([...inFlightSeqs].map(pendingUserId))
          const kept = reloaded ? mergeReloaded(reloaded, prev, live) : prev.filter((m) => m.id !== PENDING_REPLY_ID)
          // 남은 요청이 있으면 대기 말풍선을 맨 끝에 다시 두고 남은 요청의 글로 되돌린다
          const tail = isReplyDone(true) ? [] : prev.filter((m) => m.id === PENDING_REPLY_ID).map(redrawPending)
          return [...kept, ...tail]
        })
        if (reloaded === null || !hasReplyAfter(reloaded, content)) setError(STREAM_LOST_ERROR)
      }

      try {
        const response = await request(appendDelta)
        // 사용자 메시지를 제자리에 두고 코치 답은 바로 뒤에 둔다. 밀려난 응답(superseded)은 사용자 메시지뿐이다
        // 흘러나온 글과 저장된 글이 다를 수 있으므로(되묻기 문장, 마무리 질문, 대체 답변) 저장된 메시지로 바꾼다
        settle([
          ...response.messages.filter((m) => m.role === 'user'),
          ...response.messages.filter((m) => m.role === 'assistant'),
        ])
        if (response.replanFailed) {
          // 교재는 저장됐으니 재분배만 한 번 다시 시도한다. 실패해도 대화는 그대로 둔다
          await regeneratePlan().catch((e: unknown) => console.error('계획 다시 나누기 실패', e))
        }
        return true
      } catch (e) {
        console.error('채팅 전송 실패', e) // 오류 객체만 남기고 메시지 내용은 남기지 않는다
        if (e instanceof StreamInterruptedError) {
          // 보낸 글은 이미 저장됐으니 입력창에 되돌리지 않는다
          await recover()
          return true
        }
        settle([])
        setError(e instanceof InvalidContentError ? INVALID_CONTENT_ERROR : SEND_ERROR)
        return false
      }
    },
    [date, cancelFrame],
  )

  const send = useCallback(
    (content: string) => deliver(content, (onDelta) => sendChatMessage(content, onDelta)),
    [deliver],
  )

  const choose = useCallback(
    (messageId: string, answer: 'yes' | 'no') =>
      deliver(answer === 'yes' ? '응' : '아니', () => sendChatChoice(messageId, answer)),
    [deliver],
  )

  return { messages, loaded, opening, sending: inFlight > 0, error, send, choose }
}

// 사이드바 채팅방 목록. 열릴 때마다 다시 불러오며, 오늘 채팅방은 항상 맨 위에 둔다
export function useChatDates(open: boolean): { dates: string[]; error: string | null } {
  const [dates, setDates] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let ignore = false
    fetchChatDates()
      .then((result) => {
        if (!ignore) {
          setDates(result)
          setError(null)
        }
      })
      .catch((e: unknown) => {
        if (!ignore) setError(toErrorMessage(e))
      })
    return () => {
      ignore = true
    }
  }, [open])

  const today = todayKey()
  return { dates: dates.includes(today) ? dates : [today, ...dates], error }
}
