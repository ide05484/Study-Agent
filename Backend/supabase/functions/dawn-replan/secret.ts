// 예약 호출의 비밀 값을 비교하는 순수 모듈(Supabase를 부르지 않는다).

async function digest(value: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(value);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

// 보낸 값이 함수 쪽 비밀 값과 같으면 true. 어느 쪽이든 비어 있으면 false
// 앞부분이 맞을수록 늦게 거절하는 시간 차이가 없게, 두 값의 SHA-256 요약을 전체 길이로 비교한다
export async function secretMatches(
  provided: string | null,
  expected: string | undefined,
): Promise<boolean> {
  if (!provided || !expected) return false;
  const a = await digest(provided);
  const b = await digest(expected);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
