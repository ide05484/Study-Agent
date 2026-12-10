# 로컬 실행 · 빌드 가이드

Frontend는 내 PC에서 띄우고, Supabase(DB·인증·Edge Functions)는 **클라우드의 개발용 프로젝트**를 쓴다. Docker는 필요 없다. 배포는 [DEPLOY.md](DEPLOY.md).

```
내 PC                                    Supabase 클라우드 (개발용 프로젝트)
Frontend  npm run dev  ── supabase-js ──▶  DB · Auth · Edge Functions
Backend   npx supabase CLI ── db push / functions deploy ──▶
```

## 0. 준비물

- Node.js 20 이상
- Supabase 계정과 **개발용 프로젝트** 1개 (무료 플랜)
- OpenAI API 키 (채팅·코치 기능)

최초 1회 의존성 설치:

```bash
cd Backend && npm install
cd ../Frontend && npm install
```

> 개발용 프로젝트는 운영과 분리한다. 실제 배포할 때는 운영용 프로젝트를 새로 만들고 DEPLOY.md를 따른다.

## 1. Supabase 개발 프로젝트 연결 (최초 1회)

`Backend/`에서 실행한다.

1. https://supabase.com/dashboard 에서 프로젝트를 만든다. 지역은 Seoul(ap-northeast-2)을 권장하며, DB 비밀번호를 기록해 둔다.
2. CLI를 로그인하고 프로젝트에 연결한다. Project ref는 프로젝트 URL `https://<ref>.supabase.co`의 `<ref>`다.
   ```bash
   npx supabase login
   npx supabase link --project-ref <ref>   # DB 비밀번호 입력
   ```
3. DB 스키마를 적용한다. 적용 결과는 대시보드 → Table Editor에서 확인한다.
   ```bash
   npm run db:push
   ```
4. Edge Function 비밀 값을 등록하고 함수를 배포한다.
   `supabase/functions/.env`를 만들고 아래 키를 채운다(git에 올라가지 않는다). 값이 없는 키는 줄을 비워 두거나 지운다.
   ```
   OPENAI_API_KEY=
   KAKAO_REST_API_KEY=
   VAPID_PUBLIC_KEY=
   VAPID_PRIVATE_KEY=
   VAPID_SUBJECT=
   DAWN_REPLAN_SECRET=
   ```
   `DAWN_REPLAN_SECRET`은 새벽 재분배 배치가 쓰는 값이다. 무작위 32바이트를 직접 만들어 넣는다(예: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`). 비어 있으면 `dawn-replan`이 모든 요청을 401로 거절한다.
   ```bash
   npm run secrets:set
   npm run functions:deploy
   ```
5. 새벽 재분배 예약이 쓰는 Vault 값 두 개를 넣는다(프로젝트마다 1회). 마이그레이션의 `cron.schedule`은 이 두 값을 이름으로 읽고, 하나라도 없으면 매시간 아무것도 하지 않는다.
   - `dawn_replan_url`: `https://<ref>.supabase.co/functions/v1/dawn-replan` (https여야 한다)
   - `dawn_replan_secret`: 위 `.env`의 `DAWN_REPLAN_SECRET`과 같은 값

   SQL 문장을 임시 파일에 적어 실행한 뒤 파일을 지운다(값이 셸 기록에 남지 않게).
   ```sql
   select vault.create_secret('https://<ref>.supabase.co/functions/v1/dawn-replan', 'dawn_replan_url');
   select vault.create_secret('<DAWN_REPLAN_SECRET 값>', 'dawn_replan_secret');
   ```
   ```bash
   npx supabase db query --linked --file <임시 파일>
   ```
   확인은 `select name from vault.secrets;`(값은 보지 않는다)와 `select jobname, schedule from cron.job;`(→ `dawn-replan`, `10 * * * *`)으로 한다.

6. 대시보드 → Authentication → URL Configuration
   - Site URL: `http://localhost:5173`
   - Redirect URLs: `http://localhost:5173`

## 2. Frontend 실행

`Frontend/`에서 실행한다.

`Frontend/.env.local`을 만들고 개발 프로젝트의 값을 넣는다.
```
VITE_SUPABASE_URL=https://<ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=
```
```bash
npm run dev                  # http://localhost:5173
```

값은 대시보드 → Project Settings → API Keys에 있다. Publishable key는 브라우저에 노출돼도 되는 공개용 키이고, `.env.local`은 git에 올라가지 않는다.

### 빌드·테스트 확인

```bash
npm run lint      # oxlint
npm test          # Vitest: libs/ 순수 함수 테스트 (libs/<이름>.test.ts)
npm run build     # 타입 체크(tsc -b) + 프로덕션 빌드 → dist/
npm run preview   # 빌드 결과를 http://localhost:4173 에서 확인
```

테스트는 `libs/`의 순수 함수만 다룬다(컴포넌트·DOM 테스트는 없다). Supabase를 import하는 `api/`·`hooks/`는 테스트에서 불러오지 않는다.

PWA(서비스워커, 설치, 푸시)는 `npm run dev`에서는 동작하지 않는다. `build` → `preview`로 확인한다.

### 카카오 로그인 설정

카카오 키를 받았을 때 아래 순서로 설정한다.

1. [Kakao Developers](https://developers.kakao.com)에서 앱을 만든다.
2. 앱 설정 → 앱 → 플랫폼 키 → REST API 키를 확인한다(= Client ID). **그 REST API 키 안의** "카카오 로그인 Redirect URI"에 `https://ishtebcswgyagbbaakpx.supabase.co/auth/v1/callback`을 등록한다. Redirect URI는 키마다 따로 등록하므로, Supabase에 넣은 키와 다른 키에 등록하면 KOE006이 난다. "호출 허용 IP 주소"는 비워 둔다(이 키로 카카오를 부르는 Supabase Auth 서버의 IP는 고정되어 있지 않다).
3. 같은 키의 "카카오 로그인 Client Secret"을 확인하고(= Client Secret) 활성화한다.
4. 앱 → 일반 → 비즈니스 정보에서 **개인 개발자 비즈 앱**으로 전환한다(사업자등록 없이 가능). Supabase는 `scopes`를 지정해도 `account_email`을 항상 요청하므로, 이 동의항목이 없으면 KOE205가 난다.
5. 제품 설정 → 카카오 로그인 → 사용 설정 ON. 동의항목에 `profile_nickname`, `profile_image`를 설정하고, 카카오계정(이메일)은 **선택 동의**로 둔다. 이메일은 쓰지 않으며, 사용자가 거부해도 로그인된다.
6. Supabase 대시보드 → Authentication → Providers → Kakao: Enabled, Client ID·Secret 입력, "Allow users without an email" ON.
7. Authentication → URL Configuration: Site URL `http://localhost:5173`, Redirect URLs에 `http://localhost:5173/login`.

- 키와 Secret은 Supabase 대시보드에만 넣고 저장소 파일에는 적지 않는다.

## 3. 스키마·함수를 바꿨을 때

`Backend/`에서 실행한다.

| 바꾼 것 | 할 일 |
|---|---|
| DB 스키마 | `npx supabase migration new <이름>`으로 새 파일 작성 → `npm run db:push` |
| Edge Function | `npm run functions:deploy` (함수 하나만: `npx supabase functions deploy <이름> --use-api`) |
| `supabase/functions/.env` | `npm run secrets:set` 후 함수 재배포 |
| DB 타입 갱신 | `npm run gen:types` → `Frontend/src/interfaces/database.ts` |

- 이미 `db push`한 마이그레이션 파일은 고치지 않는다. 적용 이력이 남아 있어 다시 반영되지 않는다.
- Supabase MCP의 `apply_migration`으로 적용했다면 이력 버전이 적용 시각으로 기록된다. `supabase_migrations.schema_migrations`의 `version`을 로컬 파일 이름의 타임스탬프로 바꿔 둬야 CLI `db push`가 같은 파일을 다시 적용하지 않는다.
- 개발 DB를 처음부터 다시 만들려면 `npx supabase db reset --linked`를 쓴다. **개발 프로젝트의 데이터가 모두 지워진다.**
- Edge Function 로그는 대시보드 → Edge Functions → 함수 선택 → Logs에서 본다.
- `chat` 답변 속도는 로그에서 `"call":"timing"` 줄로 본다. 요청 하나에 한 줄이고 `path`(`reply` GPT 답변 / `fixed` 정해진 문구 / `chip` / `limit` / `superseded` / `failed`), `total`(ms), `stages`(`load`·`insert`·`bundle`·`analyze`·`claim`·`save`·`context`·`reply`·`store`, 스트림이면 요청 시작부터 첫 조각까지의 `first_delta`)가 들어 있다. 토큰 사용량은 `"call":"analyze"`·`"call":"reply"` 줄이다. 로그 보관 기간이 짧으니(개발 프로젝트는 하루 정도) 측정은 쓰고 나서 바로 모은다.
- Edge Function의 순수 로직(`_shared/plan.ts` 등)은 `npm test`(deno test)로 확인한다.

### 새벽 재분배 확인

`dawn-replan`은 사용자 시간대로 새벽 2~3시대인 사용자만 처리한다. 새벽을 기다리지 않고 확인하려면 테스트 계정의 시간대를 "지금이 2시대인 시간대"로 잠시 바꾼다(확인용 우회 경로는 두지 않았다).

1. 비밀 값 없이, 또 틀린 값으로 불러 401이 오는지 본다(이때는 DB를 읽지 않는다).
   ```bash
   curl -i -X POST "https://<ref>.supabase.co/functions/v1/dawn-replan" -H "x-dawn-replan-secret: wrong"
   ```
2. 올바른 값으로 부르면 `{"due":n,"ok":n,"failed":n}` 요약이 온다. 낮에 부르면 때가 된 사용자가 없어 `due: 0`이다.
3. 테스트 계정의 `profiles.timezone`을 지금이 현지 2시대인 값으로 바꾸고 `last_replanned_on`을 비운 뒤 부른다. 확인할 것: 지난 `pending`이 `skipped`로 바뀌고 오늘부터 다시 나뉜다, `done`·`partial` 줄은 그대로다, `last_replanned_on`이 갱신된다, 같은 시간대에 다시 불러도 `due: 0`이다. 끝나면 시간대를 되돌린다.
4. 함수 로그에서 `{"call":"dawn_replan",…}` 요약 한 줄을 본다. 예약 실행 기록은 `select * from cron.job_run_details order by start_time desc limit 5;`, HTTP 응답은 `select id, status_code from net._http_response order by id desc limit 5;`로 본다.

### Mock 공부 데이터

계획이 잘 나뉘는지 확인할 때 쓰는 교재·진도·시험 점수 묶음이다. `Backend/`에서 실행한다.

```bash
npm run plan:preview -- --today 2026-11-10       # DB 없이 계획 계산 결과 보기
npm run --silent mock:sql -- <USER_ID> > <저장소 밖 경로>/study-mock.sql   # 한 사용자에게 넣을 SQL
npx supabase db query --linked -f <저장소 밖 경로>/study-mock.sql      # 개발 프로젝트에 실행 (link 필요)
```

- 미리보기는 회독마다 `목표일 → 끝나는 날`과 못 끝낸 분량을 보여 준다. `--today`를 시험 7일 전 이후로 주면 마지막 주 상한(D-8 분량)을 적용한 결과가 나온다.
- SQL은 delete를 포함하므로 Supabase MCP `execute_sql`로는 막힌다. CLI `db query`나 대시보드 SQL Editor로 실행한다. `--silent`를 빼면 npm 안내 줄이 SQL 파일에 섞인다.

- 원본은 `scripts/mock/study-mock.json`이다. 실제 점수가 들어 있어 git에 올리지 않는다(저장소가 공개). 없으면 가짜 값의 `study-mock.example.json`을 쓴다. 다른 파일을 쓰려면 경로를 인자로 준다.
- **개발 프로젝트에서만 실행한다.** SQL은 그 사용자의 교재·계획·시험 기록을 지우고 다시 넣고, 시험일을 바꾼다. 채팅과 학습 기록은 그대로 둔다.
- SQL을 넣은 뒤에는 계획이 비어 있다. 공부 설정에서 시험일을 저장하면(또는 교재를 바꾸면) `plan-generator`가 다시 나눈다.
- `<USER_ID>`는 대시보드 Authentication → Users에서 확인한다.

### 분석 GPT 모델·생각 수준 비교

`Backend/`에서 `npm run analyze:compare -- --runs gpt-5.6:low,gpt-5.4-mini:low,gpt-4.1-mini:- --repeat 3`을 실행하면 합성 문장으로 chat 분석 호출의 속도와 결과 차이를 `모델:effort`별로 비교한다. 첫 항목이 기준이고, effort `-`는 `reasoning`을 보내지 않는다(추론 모델이 아닌 경우). `--runs`를 생략하면 기본 목록(8개)을 모두 돌린다. 모델이나 effort를 받지 않는다는 거절(400·403·404)을 받은 실행은 나머지 호출을 건너뛴다. 실제 OpenAI를 부르므로 비용이 들고, 키는 `supabase/functions/.env`의 `OPENAI_API_KEY`를 읽는다(`--out <저장소 밖 경로>/analyze-compare.json`을 주면 원문을 파일로 저장한다. 저장소 안에 쓰면 커밋될 수 있다).

## 4. 자주 나는 문제

| 증상 | 해결 |
|---|---|
| 화면이 하얗고 콘솔에 `VITE_SUPABASE_URL ... 설정되어 있지 않습니다` | `Frontend/.env.local`이 없다. 2절대로 만들고 값을 채운 뒤 서버 재시작 |
| `Failed to fetch` | `.env.local`의 URL·키를 확인한다. 무료 프로젝트는 오래 쓰지 않으면 일시 정지되므로 대시보드에서 Restore |
| `relation "public.…" does not exist` | 스키마를 아직 적용하지 않았다. `npm run db:push` |
| Edge Function 호출이 404 | 함수를 배포하지 않았다. `npm run functions:deploy` |
| 브라우저에서 504 `Outdated Optimize Dep` | 개발 서버 종료 → `Frontend/node_modules/.vite` 삭제 → `npx vite --force`로 재시작. 개발 서버를 두 개 띄우지 않는다. |

## 5. (선택) Docker로 로컬 Supabase 띄우기

Docker Desktop이 있으면 Supabase 전체를 내 PC에서 띄울 수 있다. 데이터를 마음껏 초기화할 수 있고 Edge Function을 바로 다시 실행할 수 있다.

```bash
# Backend/
npm start                 # 로컬 Supabase 시작 (URL·키 출력, 다시 보기: npx supabase status)
npm run db:reset          # 마이그레이션 재적용 + seed.sql
npm run functions:serve   # Edge Functions 로컬 실행 (supabase/functions/.env)
npm run gen:types:local   # 로컬 DB 기준 타입 생성
npm run stop
```

이때 `Frontend/.env.local`은 `VITE_SUPABASE_URL=http://127.0.0.1:54321`과 `npx supabase status`의 Publishable key로 바꾼다. 로컬 Studio는 http://127.0.0.1:54323 이다.
