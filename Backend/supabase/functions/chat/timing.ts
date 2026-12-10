// 한 요청의 단계별 처리 시간을 재는 순수 모듈(OpenAI·Supabase를 부르지 않는다).
// 로그에는 단계 이름과 ms, 끝난 길(path)만 남기고 사용자 글·답변 같은 데이터는 넣지 않는다.

// 요청이 끝난 길. reply는 답변 GPT를 부른 경우, fixed는 정해진 문구로 끝난 경우다
export type TimingPath =
  | "reply"
  | "fixed"
  | "chip"
  | "limit"
  | "superseded"
  | "failed";

export interface TimingReport {
  call: "timing";
  path: TimingPath;
  // 타이머를 만든 뒤 report까지 걸린 ms
  total: number;
  stages: Record<string, number>;
}

export interface Timer {
  // 직전 mark(처음엔 타이머를 만든 시각)부터의 경과 ms를 이 단계에 더한다
  mark(stage: string): void;
  report(path: TimingPath): TimingReport;
}

export function createTimer(
  now: () => number = () => performance.now(),
): Timer {
  const start = now();
  let last = start;
  const stages: Record<string, number> = {};

  return {
    mark(stage) {
      const current = now();
      stages[stage] = (stages[stage] ?? 0) + (current - last);
      last = current;
    },
    report(path) {
      const rounded: Record<string, number> = {};
      for (const [stage, ms] of Object.entries(stages)) {
        rounded[stage] = Math.round(ms);
      }
      return {
        call: "timing",
        path,
        total: Math.round(now() - start),
        stages: rounded,
      };
    },
  };
}
