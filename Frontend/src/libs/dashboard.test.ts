import { describe, expect, it } from 'vitest'
import type { MockExam } from '../interfaces/mockExam.ts'
import type { Subject } from '../interfaces/subject.ts'
import type { Book, DailyTaskWithBook, TaskStatus } from '../interfaces/study.ts'
import { addDays } from './date.ts'
import {
  buildHeat,
  buildSubjects,
  buildWeekly,
  countStreak,
  defaultTrendSubject,
  heatDay,
  heatDayLabel,
  HEATMAP_WEEKS,
  STREAK_MAX_DAYS,
  type HeatDay,
} from './dashboard.ts'

function task(status: TaskStatus, overrides: Partial<DailyTaskWithBook> = {}): DailyTaskWithBook {
  return {
    id: 't',
    book_id: 'b',
    task_date: '2026-11-10',
    start_unit: 1,
    end_unit: 1,
    round: 1,
    status,
    book: { subject: 'korean', title: '교재', unit: 'chapter', target_rounds: 1 },
    ...overrides,
  }
}

function book(overrides: Partial<Book> = {}): Book {
  return {
    id: 'b',
    subject: 'korean',
    title: '교재',
    total_units: 10,
    current_unit: 0,
    unit: 'chapter',
    target_rounds: 1,
    current_round: 1,
    daily_amount: null,
    round_targets: [],
    ...overrides,
  }
}

describe('heatDay', () => {
  const date = '2026-11-10'

  it('순공시간이 있으면 time이고 단계는 순공시간 단계', () => {
    expect(heatDay(date, 130, [], false)).toEqual({ date, kind: 'time', minutes: 130, level: 2 })
    expect(heatDay(date, 0, [task('done')], true)).toEqual({ date, kind: 'time', minutes: 0, level: 1 })
  })

  it('순공시간이 없고 진행률이 있으면 dot과 percent', () => {
    expect(heatDay(date, undefined, [task('done'), task('partial')], false)).toEqual({
      date,
      kind: 'dot',
      percent: 75,
    })
  })

  it('진행률 0이고 공부 기록이 있으면 percent null인 dot', () => {
    expect(heatDay(date, undefined, [task('pending')], true)).toEqual({ date, kind: 'dot', percent: null })
    expect(heatDay(date, undefined, [], true)).toEqual({ date, kind: 'dot', percent: null })
  })

  it('그 밖은 empty', () => {
    expect(heatDay(date, undefined, [task('pending'), task('skipped')], false)).toEqual({ date, kind: 'empty' })
    expect(heatDay(date, undefined, [], false)).toEqual({ date, kind: 'empty' })
  })
})

describe('heatDayLabel', () => {
  const date = '2026-11-13'

  it('순공시간이 있으면 시간을 보인다', () => {
    expect(heatDayLabel({ date, kind: 'time', minutes: 200, level: 3 })).toBe('11월 13일 · 순공 3시간 20분')
  })

  it('순공시간을 안 적은 날은 분량 진행률이나 공부 기록 있음을 보인다', () => {
    expect(heatDayLabel({ date, kind: 'dot', percent: 75 })).toBe('11월 13일 · 순공시간 안 적음, 분량 75%')
    expect(heatDayLabel({ date, kind: 'dot', percent: null })).toBe('11월 13일 · 순공시간 안 적음, 공부 기록 있음')
  })

  it('기록이 없는 날은 기록 없음', () => {
    expect(heatDayLabel({ date, kind: 'empty' })).toBe('11월 13일 · 기록 없음')
  })

  it('오늘 뒤 날짜는 문구가 없다', () => {
    expect(heatDayLabel({ date, kind: 'future' })).toBeUndefined()
  })
})

describe('buildHeat', () => {
  it('길이는 HEATMAP_WEEKS x 7, 오늘 뒤는 future', () => {
    const start = '2026-07-06'
    const today = addDays(start, 10)
    const heat = buildHeat(start, today, [], new Set(), [])
    expect(heat).toHaveLength(HEATMAP_WEEKS * 7)
    expect(heat[10].kind).toBe('empty')
    expect(heat[11]).toEqual({ date: addDays(start, 11), kind: 'future' })
    expect(heat.slice(11).every((day) => day.kind === 'future')).toBe(true)
  })

  // 새벽 1시에 앱을 열면 todayKey()가 전날(공부 날짜)을 돌려준다. 그때 달력상 오늘은 아직 future여야 한다
  it('새벽 경계: today가 공부 날짜(전날)면 달력상 다음 날은 future', () => {
    const start = '2026-07-06'
    const studyDay = addDays(start, 10) // 달력상 11번째 날 새벽 1시 → 공부 날짜는 10번째 날
    const heat = buildHeat(start, studyDay, [], new Set([studyDay]), [{ study_date: studyDay, minutes: 200 }])
    const byDate = new Map(heat.map((day) => [day.date, day]))
    expect(byDate.get(studyDay)).toEqual({ date: studyDay, kind: 'time', minutes: 200, level: 2 })
    expect(byDate.get(addDays(studyDay, 1))).toEqual({ date: addDays(studyDay, 1), kind: 'future' })
  })

  it('날짜별로 순공시간·분량·공부 기록을 합쳐 칸을 만든다', () => {
    const start = '2026-07-06'
    const heat = buildHeat(
      start,
      addDays(start, 5),
      [task('done', { task_date: addDays(start, 1) })],
      new Set([addDays(start, 2)]),
      [{ study_date: addDays(start, 3), minutes: 250 }],
    )
    expect(heat[1]).toEqual({ date: addDays(start, 1), kind: 'dot', percent: 100 })
    expect(heat[2]).toEqual({ date: addDays(start, 2), kind: 'dot', percent: null })
    expect(heat[3]).toEqual({ date: addDays(start, 3), kind: 'time', minutes: 250, level: 3 })
  })
})

describe('countStreak', () => {
  const heatStart = '2026-07-06'
  const today = addDays(heatStart, 100)
  const streakStart = addDays(today, -(STREAK_MAX_DAYS - 1))

  // studiedOffsets: 잔디 첫날 기준 며칠째 날이 공부한 날(dot)인지
  function heatWith(studiedOffsets: number[], last = today): HeatDay[] {
    return Array.from({ length: HEATMAP_WEEKS * 7 }, (_, i): HeatDay => {
      const date = addDays(heatStart, i)
      if (date > last) return { date, kind: 'future' }
      return studiedOffsets.includes(i) ? { date, kind: 'dot', percent: null } : { date, kind: 'empty' }
    })
  }

  it('오늘 기록이 있으면 오늘부터 이어진 날을 센다', () => {
    expect(countStreak(heatWith([98, 99, 100]), today, new Set(), streakStart)).toBe(3)
  })

  it('오늘이 비어 있으면 어제까지 이어진 날을 센다', () => {
    expect(countStreak(heatWith([98, 99]), today, new Set(), streakStart)).toBe(2)
  })

  it('오늘과 어제가 모두 비면 0', () => {
    expect(countStreak(heatWith([97, 98]), today, new Set(), streakStart)).toBe(0)
  })

  it('잔디 첫날을 넘어 공부한 날짜로 이어 센다', () => {
    const before = new Set([addDays(heatStart, -1), addDays(heatStart, -2)])
    expect(countStreak(heatWith([0, 1]), addDays(heatStart, 1), before, streakStart)).toBe(4)
  })

  it('start보다 앞은 세지 않는다', () => {
    const start = addDays(heatStart, -1)
    const before = new Set([addDays(heatStart, -1), addDays(heatStart, -2)])
    expect(countStreak(heatWith([0, 1]), addDays(heatStart, 1), before, start)).toBe(3)
  })

  it('365일이 상한', () => {
    const farToday = addDays(heatStart, 139)
    const all = Array.from({ length: 140 }, (_, i) => i)
    const before = new Set(Array.from({ length: 400 }, (_, i) => addDays(heatStart, -(i + 1))))
    const start = addDays(farToday, -(STREAK_MAX_DAYS + 30))
    expect(countStreak(heatWith(all, farToday), farToday, before, start)).toBe(STREAK_MAX_DAYS)
  })

  it('새벽 경계: today를 공부 날짜(전날)로 넘기면 그 날짜 기준으로 센다', () => {
    // 달력상으로는 101번째 날 자정 직후여도 공부 날짜는 100번째 날이다. 그 날과 이전만 센다
    expect(countStreak(heatWith([99, 100]), today, new Set(), streakStart)).toBe(2)
  })
})

describe('buildWeekly', () => {
  it('같은 과목의 다른 단위는 더하지 않고 단위마다 센다', () => {
    const tasks = [
      task('pending', {
        start_unit: 1,
        end_unit: 10,
        book: { subject: 'korean', title: 'a', unit: 'session', target_rounds: 1 },
      }),
      task('pending', {
        start_unit: 1,
        end_unit: 7,
        book: { subject: 'korean', title: 'b', unit: 'day', target_rounds: 1 },
      }),
    ]
    expect(buildWeekly(tasks)).toEqual([
      {
        subject: 'korean',
        amounts: [
          { unit: 'session', amount: 10 },
          { unit: 'day', amount: 7 },
        ],
      },
    ])
  })

  it('분량 없는 과목은 빠진다', () => {
    const result = buildWeekly([task('pending')])
    expect(result.map((goal) => goal.subject)).toEqual(['korean'])
  })
})

describe('buildSubjects', () => {
  it('목표 회독 기준 진도율을 반올림한다', () => {
    const one = [book({ total_units: 3, current_unit: 1, target_rounds: 1 })]
    expect(buildSubjects(one).find((s) => s.subject === 'korean')?.percent).toBe(33)
    const two = [book({ total_units: 10, target_rounds: 2, current_round: 2, current_unit: 5 })]
    expect(buildSubjects(two).find((s) => s.subject === 'korean')?.percent).toBe(75)
  })

  it('교재 없는 과목은 hasBooks false, 0%', () => {
    const english = buildSubjects([book()]).find((s) => s.subject === 'english')
    expect(english).toMatchObject({ percent: 0, hasBooks: false, remaining: [] })
  })

  it('다 끝낸 교재는 remaining에서 빠진다', () => {
    const finished = book({ id: 'finished', total_units: 10, current_unit: 10 })
    const doing = book({ id: 'doing', current_unit: 3 })
    const korean = buildSubjects([finished, doing]).find((s) => s.subject === 'korean')
    expect(korean?.remaining.map((b) => b.id)).toEqual(['doing'])
    expect(korean?.hasBooks).toBe(true)
  })
})

describe('defaultTrendSubject', () => {
  function exam(subjects: Subject[]): MockExam {
    return {
      id: 'e',
      name: '모의고사',
      kind: 'mock',
      taken_on: '2026-11-10',
      scores: subjects.map((subject) => ({ subject, score: 80 })),
    } as MockExam
  }

  it('점수가 없으면 첫 과목', () => {
    expect(defaultTrendSubject([])).toBe('korean')
    expect(defaultTrendSubject([exam([])])).toBe('korean')
  })

  it('점수가 있는 첫 과목(과목 순서 기준)', () => {
    expect(defaultTrendSubject([exam(['public_health']), exam(['english'])])).toBe('english')
  })
})
