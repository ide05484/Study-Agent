// 새벽 재분배 때가 됐는지 가리는 순수 모듈(Supabase를 부르지 않는다).
import { studyDayKey } from "../_shared/date.ts";

// 공부 하루가 시작한 뒤(현지 2시) 두 시간 동안만 대상이다. 매시 10분에 돌아 이 구간에 두 번 기회가 있다
const DUE_HOURS = [2, 3];

// now가 사용자 시간대로 새벽 2~3시대이고, 오늘 공부 날짜에 아직 나누지 않았으면 true
// 시간대 이름이 잘못됐으면 예외 없이 false
export function isDawnReplanDue(
  now: Date,
  timeZone: string,
  lastReplannedOn: string | null,
): boolean {
  try {
    const hour = Number(
      new Intl.DateTimeFormat("en-US", {
        timeZone,
        hour: "numeric",
        hourCycle: "h23",
      }).format(now),
    );
    if (!DUE_HOURS.includes(hour)) return false;
    // YYYY-MM-DD는 문자열 비교가 날짜 비교와 같다
    return lastReplannedOn === null ||
      studyDayKey(now, timeZone) > lastReplannedOn;
  } catch {
    return false;
  }
}
