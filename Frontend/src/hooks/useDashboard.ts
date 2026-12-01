import { useEffect, useState } from 'react'
import { fetchBooks, fetchDailyTasks, fetchStudyDates, fetchStudyTime } from '../api/study.ts'
import { addDays, startOfWeek, todayKey } from '../libs/date.ts'
import { toErrorMessage } from '../libs/errors.ts'
import {
  buildHeat,
  buildSubjects,
  buildWeekly,
  countStreak,
  HEATMAP_WEEKS,
  STREAK_MAX_DAYS,
  type DashboardData,
} from '../libs/dashboard.ts'

export function useDashboard(): { data: DashboardData | null; error: string | null } {
  const [data, setData] = useState<DashboardData | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let ignore = false
    const today = todayKey()
    const thisWeek = startOfWeek(today)
    const heatStart = addDays(thisWeek, -7 * (HEATMAP_WEEKS - 1))

    const heatEnd = addDays(thisWeek, 6)

    // 연속 공부는 시험 주기(1년)까지만 센다. 학습 기록·순공시간은 이 기간을 한 번에 받아 잔디에도 쓴다
    const streakStart = addDays(today, -(STREAK_MAX_DAYS - 1))
    const from = streakStart < heatStart ? streakStart : heatStart

    Promise.all([
      fetchBooks(),
      fetchDailyTasks(heatStart, heatEnd),
      fetchStudyDates(from, heatEnd),
      fetchStudyTime(from, heatEnd),
    ])
      .then(([books, tasks, studyDates, studyTime]) => {
        if (ignore) return
        const weekTasks = tasks.filter((t) => t.task_date >= thisWeek)
        const studied = new Set(studyDates)
        const heat = buildHeat(heatStart, today, tasks, studied, studyTime)
        const studiedDates = new Set([...studyDates, ...studyTime.map((row) => row.study_date)])
        setData({
          heat,
          streak: countStreak(heat, today, studiedDates, streakStart),
          weekly: buildWeekly(weekTasks),
          weeklyDone: weekTasks.filter((t) => t.status === 'done').length,
          weeklyTotal: weekTasks.length,
          subjects: buildSubjects(books),
        })
      })
      .catch((e: unknown) => {
        if (!ignore) setError(toErrorMessage(e))
      })
    return () => {
      ignore = true
    }
  }, [])

  return { data, error }
}
