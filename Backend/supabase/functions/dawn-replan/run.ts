// 때가 된 사용자를 골라 한 명씩 다시 나누는 순수 모듈(Supabase를 부르지 않는다).
// 실제 호출은 deps로 받는다.
import { studyDayKey } from "../_shared/date.ts";
import { isDawnReplanDue } from "./due.ts";

// profiles에서 읽는 컬럼
interface ProfileRow {
  id: string;
  timezone: string;
  last_replanned_on: string | null;
}

export type ReplanCandidate = ProfileRow;

export interface DawnSummary {
  due: number;
  ok: number;
  failed: number;
}

export interface DawnDeps {
  replanUser(userId: string): Promise<void>;
  markDone(userId: string, studyDay: string): Promise<void>;
  onError(error: unknown): void;
}

// 한 명이 실패해도 나머지는 계속한다. 실패한 사용자는 markDone을 부르지 않아 다음 시각에 다시 시도된다
export async function runDawnReplan(
  candidates: ReplanCandidate[],
  now: Date,
  deps: DawnDeps,
): Promise<DawnSummary> {
  const due = candidates.filter((c) =>
    isDawnReplanDue(now, c.timezone, c.last_replanned_on)
  );
  let ok = 0;
  let failed = 0;
  for (const user of due) {
    try {
      await deps.replanUser(user.id);
      await deps.markDone(user.id, studyDayKey(now, user.timezone));
      ok++;
    } catch (e) {
      failed++;
      deps.onError(e);
    }
  }
  return { due: due.length, ok, failed };
}
