import { createClient } from '@supabase/supabase-js'
import type { Database } from '../interfaces/database.ts'

const envUrl = import.meta.env.VITE_SUPABASE_URL
const envKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

if (!envUrl || !envKey) {
  throw new Error('VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY가 .env.local에 설정되어 있지 않습니다.')
}

// 아래 함수들에서도 쓰려고 확인한 값을 상수로 둔다(함수 안에서는 위 검사의 좁히기가 남지 않는다)
const SUPABASE_URL: string = envUrl
const SUPABASE_KEY: string = envKey

export const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_KEY)

// Edge Function을 fetch로 직접 부를 때 쓰는 주소. 스트림 응답을 읽어야 하는 호출만 쓴다(functions.invoke는 본문을 다 받고 돌려준다)
export function functionUrl(name: string): string {
  return `${SUPABASE_URL}/functions/v1/${name}`
}

// functions.invoke와 같은 헤더. 로그인 세션이 없으면 publishable key로 보내고 함수가 401로 거절한다
export async function functionHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession()
  return {
    'content-type': 'application/json',
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${data.session?.access_token ?? SUPABASE_KEY}`,
  }
}

// insert 시 RLS(user_id = auth.uid())를 통과하려면 로그인한 사용자 id가 필요하다
export async function requireUserId(): Promise<string> {
  const { data } = await supabase.auth.getUser()
  if (!data.user) throw new Error('로그인이 필요해요.')
  return data.user.id
}
