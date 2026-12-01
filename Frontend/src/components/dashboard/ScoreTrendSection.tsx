import { useState } from 'react'
import { Link } from 'react-router'
import type { ScoreTrendState } from '../../hooks/useScoreTrend.ts'
import type { Subject } from '../../interfaces/subject.ts'
import { defaultTrendSubject } from '../../libs/dashboard.ts'
import { SUBJECT_LABELS, SUBJECTS } from '../../libs/subjects.ts'
import ScoreTrendChart from '../settings/ScoreTrendChart.tsx'
import ChipGroup, { type ChipOption } from '../ui/ChipGroup.tsx'
import Notice from '../ui/Notice.tsx'

const SUBJECT_OPTIONS: ChipOption<Subject>[] = SUBJECTS.map((s) => ({ value: s, label: SUBJECT_LABELS[s] }))

interface ScoreTrendSectionProps {
  // 대시보드가 다른 영역과 함께 바로 불러온 점수(useScoreTrend)
  trend: ScoreTrendState
}

// 대시보드의 모의고사 점수 추이. 과목 칩으로 한 과목씩 꺾은선을 보여 준다
export default function ScoreTrendSection({ trend }: ScoreTrendSectionProps) {
  const { exams, loading, error } = trend
  const [picked, setPicked] = useState<Subject | null>(null)

  if (loading) return <Notice>불러오는 중…</Notice>
  if (error) return <Notice tone="error">{error}</Notice>
  if (exams.length === 0) {
    return (
      <Notice>
        아직 점수가 없어요.{' '}
        <Link to="/settings?tab=scores" className="inline-flex min-h-11 items-center font-bold text-fg underline">
          공부 설정에서 시험 점수를 남겨 보세요.
        </Link>
      </Notice>
    )
  }

  const subject = picked ?? defaultTrendSubject(exams)
  return (
    <div className="flex flex-col gap-3">
      <ChipGroup label="과목" options={SUBJECT_OPTIONS} value={subject} onChange={setPicked} />
      <ScoreTrendChart exams={exams} subject={subject} />
    </div>
  )
}
