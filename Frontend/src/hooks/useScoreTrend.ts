import { useEffect, useState } from 'react'
import { fetchMockExams } from '../api/exams.ts'
import type { MockExam } from '../interfaces/mockExam.ts'
import { toErrorMessage } from '../libs/errors.ts'

export interface ScoreTrendState {
  exams: MockExam[]
  loading: boolean
  error: string | null
}

// 대시보드의 점수 추이용 읽기 전용 조회. 다른 영역과 따로 불러와 실패해도 서로 막지 않는다
export function useScoreTrend(): ScoreTrendState {
  const [exams, setExams] = useState<MockExam[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let ignore = false
    fetchMockExams()
      .then((result) => {
        if (!ignore) setExams(result)
      })
      .catch((e: unknown) => {
        if (!ignore) setError(toErrorMessage(e))
      })
      .finally(() => {
        if (!ignore) setLoading(false)
      })
    return () => {
      ignore = true
    }
  }, [])

  return { exams, loading, error }
}
