import { useState } from 'react'
import { heatDayLabel, type HeatDay, type HeatLevel } from '../../libs/dashboard.ts'

// Tailwind가 클래스를 찾을 수 있도록 단계별 클래스를 그대로 적는다
const LEVEL_CLASSES: Record<HeatLevel, string> = {
  0: 'bg-heat-0',
  1: 'bg-heat-1',
  2: 'bg-heat-2',
  3: 'bg-heat-3',
  4: 'bg-heat-4',
}

const LEVELS: HeatLevel[] = [0, 1, 2, 3, 4]

interface HeatCellProps {
  day: HeatDay
  selected: boolean
  onSelect: (date: string) => void
}

// 칸이 작아야 20주가 들어가므로 터치 영역 44px 규칙의 예외다(DESIGN.md)
function HeatCell({ day, selected, onSelect }: HeatCellProps) {
  const label = heatDayLabel(day)
  const colorClass = day.kind === 'future' ? '' : day.kind === 'time' ? LEVEL_CLASSES[day.level] : LEVEL_CLASSES[0]
  const className = `flex aspect-square items-center justify-center rounded-[3px] ${colorClass}`
  if (day.kind === 'future') return <span className={className} />
  return (
    <button
      type="button"
      className={`${className} ${selected ? 'outline-2 outline-offset-1 outline-accent' : ''}`}
      title={label}
      aria-label={label}
      aria-pressed={selected}
      onClick={() => onSelect(day.date)}
    >
      {day.kind === 'dot' && <span className="size-[40%] rounded-full bg-accent" aria-hidden="true" />}
    </button>
  )
}

interface StudyHeatmapProps {
  days: HeatDay[]
}

// GitHub 잔디처럼 하루 한 칸. 세로 7칸(월~일) × 가로 주 단위, 순공시간에 따라 heat-1~4.
// 순공시간을 안 적은 날은 heat-0 칸에 점(분량 진행 또는 공부 기록이 있는 날)
export default function StudyHeatmap({ days }: StudyHeatmapProps) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const selectedDay = days.find((day) => day.date === selectedDate)

  // 같은 칸을 다시 누르면 선택을 푼다
  function toggle(date: string) {
    setSelectedDate((current) => (current === date ? null : date))
  }

  return (
    <div>
      <div
        className="grid auto-cols-fr grid-flow-col grid-rows-7 gap-[3px]"
        role="group"
        aria-label="최근 공부 기록 잔디"
      >
        {days.map((day) => (
          <HeatCell key={day.date} day={day} selected={day.date === selectedDate} onSelect={toggle} />
        ))}
      </div>
      <p className="mt-2 min-h-5 text-sm text-fg" aria-live="polite">
        {selectedDay ? heatDayLabel(selectedDay) : ''}
      </p>
      <div className="mt-1 flex flex-col items-end gap-1 text-xs text-muted" aria-hidden="true">
        <div className="flex items-center gap-[3px]">
          적음
          {LEVELS.map((level) => (
            <span key={level} className={`size-2.5 rounded-[3px] ${LEVEL_CLASSES[level]}`} />
          ))}
          많음
        </div>
        <div className="flex items-center gap-1.5">
          <span className="flex size-2.5 items-center justify-center rounded-[3px] bg-heat-0">
            <span className="size-1 rounded-full bg-accent" />
          </span>
          순공시간 안 적은 날
        </div>
      </div>
    </div>
  )
}
