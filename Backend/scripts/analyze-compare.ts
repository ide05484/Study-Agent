// chat 분석 GPT의 모델과 생각(reasoning) 수준을 바꿔 속도와 결과를 비교한다(Task 10a·10b).
// chat/llm.ts의 analyzeMessage와 같은 지침·스키마·출력 상한으로 부르고 model과 reasoning.effort만 다르게 준다.
// 가짜 교재와 합성 문장만 쓴다. 실제 OpenAI를 부르므로 비용이 든다(기본값: 실행 8개 x 표본 24개 x 3번 = 576번).
//
// 사용: npm run analyze:compare -- [--runs 모델:effort,...] [--repeat 3] [--out 결과.json]
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import OpenAI from "openai";
import {
  type Analysis,
  ANALYSIS_SCHEMA,
  type BookRef,
  parseAnalysis,
} from "../supabase/functions/chat/analysis.ts";
import {
  analysisInstructions,
  type AskedAbout,
  bundleInput,
} from "../supabase/functions/chat/analysisPrompt.ts";
import type { BookDraft } from "../supabase/functions/chat/bookDraft.ts";

// _shared/openai.ts의 MODEL과 같아야 한다. 그 파일은 Deno 전용이라 불러올 수 없어 값을 복사했다. 두 곳을 맞춰야 한다
const MODEL = "gpt-5.6";
// chat/llm.ts의 ANALYZE_MAX_OUTPUT_TOKENS, ANALYZE_REQUEST_OPTIONS와 같게 맞춘다
const MAX_OUTPUT_TOKENS = 1500;
const REQUEST_OPTIONS = { maxRetries: 0, timeout: 20_000 };

type Effort = NonNullable<
  NonNullable<OpenAI.Responses.ResponseCreateParamsNonStreaming["reasoning"]>["effort"]
>;
const EFFORT_NAMES: readonly Effort[] = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
// effort 자리에 이 값을 쓰면 reasoning을 보내지 않는다(추론 모델이 아닌 경우)
const NO_REASONING = "-";

// 비교할 실행 하나: 모델과 생각 수준. label은 `모델:effort`다
interface RunSpec {
  label: string;
  model: string;
  // null이면 요청에 reasoning을 넣지 않는다
  effort: Effort | null;
}

// 첫 항목이 기준이다. 지금 운영값(chat/llm.ts의 ANALYZE_MODEL, ANALYZE_REASONING_EFFORT)과 같게 둔다
const DEFAULT_RUNS = [
  `${MODEL}:low`,
  "gpt-5.4-mini:low",
  "gpt-5.4-mini:none",
  "gpt-5.4-nano:low",
  `gpt-4.1-mini:${NO_REASONING}`,
  "gpt-5.6-luna:low",
  "gpt-5.6-terra:low",
  "gpt-5.6-sol:low",
].join(",");

const USAGE = "사용: npm run analyze:compare -- [--runs 모델:effort,...] [--repeat 3] [--out 결과.json]";
const DEFAULT_REPEAT = 3;
const MAX_REPEAT = 10;

// 표본에서 쓰는 오늘 날짜. 분석 지침에 들어가는 값이라 고정해 둔다
const TODAY = "2026-12-01";

// 가짜 교재. 쪽 단위 교재는 없다(교재 단위는 day·chapter·session뿐이고, 쪽 숫자는 분량에 넣지 않는 것이 맞다)
const BOOKS: BookRef[] = [
  {
    id: "b0000000-0000-4000-8000-000000000001",
    subject: "korean",
    title: "국어 문법 기본서",
    unit: "chapter",
    total_units: 20,
    current_round: 1,
    current_unit: 6,
    target_rounds: 2,
    round_targets: [],
    daily_amount: null,
  },
  {
    id: "b0000000-0000-4000-8000-000000000002",
    subject: "korean",
    title: "국어 어휘 단어장",
    unit: "day",
    total_units: 60,
    current_round: 1,
    current_unit: 10,
    target_rounds: 3,
    round_targets: [],
    daily_amount: null,
  },
  {
    id: "b0000000-0000-4000-8000-000000000003",
    subject: "english",
    title: "영어 기출 문제집",
    unit: "session",
    total_units: 20,
    current_round: 1,
    current_unit: 4,
    target_rounds: 2,
    round_targets: [],
    daily_amount: null,
  },
  {
    id: "b0000000-0000-4000-8000-000000000004",
    subject: "public_health",
    title: "공중보건 기본서 인강",
    unit: "session",
    total_units: 40,
    current_round: 1,
    current_unit: 12,
    target_rounds: 2,
    round_targets: [],
    daily_amount: null,
  },
  {
    id: "b0000000-0000-4000-8000-000000000005",
    subject: "health_admin",
    title: "보건행정 기본서",
    unit: "chapter",
    total_units: 12,
    current_round: 2,
    current_unit: 3,
    target_rounds: 3,
    round_targets: [],
    daily_amount: null,
  },
];

interface Sample {
  name: string;
  // 이 표본이 덮는 경우
  covers: string;
  // 둘 이상이면 연달아 보낸 글 묶음
  contents: string[];
  asked?: AskedAbout;
  pending?: BookDraft;
  // 학습 기록·순공시간 표본. 채택 기준에서 차이가 0건이어야 하는 표본이다
  critical?: boolean;
}

const SAMPLES: Sample[] = [
  {
    name: "기록-쪽 범위",
    covers: "쪽 범위(분량 아님)와 문제 수·틀린 수, 교재 하나뿐인 과목",
    contents: ["보건행정 30~70페이지 공부했고 기출 20문제 풀어서 5개 틀렸어"],
    critical: true,
  },
  {
    name: "기록-챕터",
    covers: "챕터 단위 'N까지'",
    contents: ["보건행정 기본서 5챕터까지 끝냈어"],
    critical: true,
  },
  {
    name: "기록-Day",
    covers: "Day 단위, 같은 과목 교재 두 권 중 교재명으로 지정",
    contents: ["국어 어휘 단어장 Day 14까지 외웠어"],
    critical: true,
  },
  {
    name: "기록-인강 범위",
    covers: "회차(강) 범위",
    contents: ["공중보건 인강 15~17강 들었어"],
    critical: true,
  },
  {
    name: "기록-회차와 문제",
    covers: "회차 단위, 문제 수·틀린 수",
    contents: ["영어 기출 5회차 풀었어. 25문제 중에 6개 틀렸어"],
    critical: true,
  },
  {
    name: "기록-회독 말함",
    covers: "회독을 직접 말한 기록",
    contents: ["보건행정 기본서 2회독 4챕터까지 봤어"],
    critical: true,
  },
  {
    name: "기록-교재 모호",
    covers: "같은 과목 교재가 여러 권인데 교재명이 없는 기록",
    contents: ["국어 7챕터 했어"],
    critical: true,
  },
  {
    name: "기록-두 과목",
    covers: "한 글에 보고가 둘",
    contents: ["오늘 국어 문법 8챕터까지 했고 영어 기출 6회차 했어"],
    critical: true,
  },
  {
    name: "순공시간",
    covers: "순공시간만 말함",
    contents: ["오늘 순공 4시간 했어"],
    critical: true,
  },
  {
    name: "순공시간-재질문 답",
    covers: "마지막 코치 메시지가 순공시간을 물은 뒤 '4시간'만 보냄",
    contents: ["4시간"],
    asked: "study_time",
    critical: true,
  },
  {
    name: "순공시간-어제 분 단위",
    covers: "어제 순공시간, 시간과 분",
    contents: ["어제는 순공 3시간 20분 했어"],
    critical: true,
  },
  {
    name: "공부 가능 시간 답",
    covers: "공부할 수 있는 시간을 물은 뒤 답(순공시간 아님)",
    contents: ["6시간 정도 할 수 있어"],
    asked: "time_available",
    // 틀리면 순공시간이 잘못 저장된다
    critical: true,
  },
  {
    name: "잘 맞은 방법",
    covers: "잘 맞은 공부 방식 말함",
    contents: ["기출 풀고 바로 백지에 써 보니까 잘 외워졌어"],
  },
  {
    name: "공부법 질문",
    covers: "과목 공부법 질문",
    contents: ["공중보건 기출은 어떻게 돌리는 게 좋아?"],
  },
  {
    name: "고민 질문",
    covers: "점수 하락·불안 질문(mental)",
    contents: ["모의고사 점수가 계속 떨어져서 너무 불안해"],
  },
  {
    name: "사용법",
    covers: "앱 사용법 질문",
    contents: ["공부한 건 여기에 어떻게 남겨?"],
  },
  {
    name: "교재 추가-일부",
    covers: "정보 일부만 말한 교재 추가",
    contents: ["보건행정 기출 문제집 추가하고 싶어"],
  },
  {
    name: "교재 추가-초안 답",
    covers: "받아 둔 초안(단위·총량 빠짐)에 답함",
    contents: ["20회분이고 3회독 할 거야"],
    pending: {
      subject: "health_admin",
      title: "보건행정 기출",
      unit: null,
      total_units: null,
      target_rounds: 1,
    },
  },
  {
    name: "마무리 말",
    covers: "공부를 마치는 말",
    contents: ["오늘은 여기까지 할게. 이제 잘게"],
  },
  {
    name: "일정 조정",
    covers: "분량을 줄이고 싶다는 말",
    contents: ["이번 주에 일이 많아서 분량 좀 줄이고 싶어"],
  },
  {
    name: "섞인 글",
    covers: "기록 + 질문",
    contents: ["영어 기출 6회차 했어. 근데 독해 시간이 계속 모자란데 어떻게 하지?"],
    critical: true,
  },
  {
    name: "연달아-고침",
    covers: "연달아 보낸 두 글, 뒤 글이 앞 글을 고침",
    contents: ["국어 문법 2챕터 했어", "아 3챕터까지야"],
    critical: true,
  },
  {
    name: "연달아-기록+시간",
    covers: "연달아 보낸 두 글, 기록과 순공시간",
    contents: ["공중보건 인강 20강까지 들었어", "순공은 3시간 반"],
    critical: true,
  },
  {
    name: "애매한 글",
    covers: "분류하기 애매한 짧은 말",
    contents: ["오늘 좀 그러네"],
  },
];

// 핵심 필드: 저장되는 값이라 결과가 다르면 곤란하다. 채택 기준 (b)의 "핵심 차이 0건"은 핵심 표본 x 핵심 필드만 센다
const CORE_LABELS = ["의도", "과목", "교재", "분량", "순공시간"] as const;
// 보조 필드: 답변 문구나 칩에 영향을 주지만 값이 저장되지는 않는다(교재 추가 초안의 제목은 자유 문장이라 뺀다)
const AUX_LABELS = ["잘 맞은 방법", "교재 추가 초안", "참고 지식", "마무리"] as const;
const FIELD_LABELS = [...CORE_LABELS, ...AUX_LABELS] as const;
type FieldLabel = typeof FIELD_LABELS[number];
type Fields = Record<FieldLabel, string>;

const isCoreLabel = (label: FieldLabel): boolean => (CORE_LABELS as readonly string[]).includes(label);

const orDash = (v: string | number | null): string => v === null ? "-" : String(v);

// 비교할 필드를 뽑는다. 순서가 바뀐 것만으로 다르다고 하지 않도록 정렬한다
function toFields(a: Analysis): Fields {
  const bookIds = [...new Set(a.entries.map((e) => orDash(e.book_id)))].sort();
  const entries = a.entries
    .map((e) =>
      [
        e.subject,
        e.round,
        e.start_unit,
        e.end_unit,
        e.questions_solved,
        e.questions_wrong,
      ].map(orDash).join("/")
    )
    .sort();
  const time = a.studyTime
    ? `${a.studyTime.minutes}분 add=${a.studyTime.add} ${a.studyTime.day}`
    : a.studyTimeInvalid
    ? "범위 밖"
    : "없음";
  const b = a.book;
  return {
    "의도": a.intent,
    "과목": orDash(a.subject),
    "교재": bookIds.join(",") || "없음",
    "분량": entries.join(" | ") || "없음",
    "순공시간": time,
    "잘 맞은 방법": a.studyTip ? "있음" : "없음",
    "교재 추가 초안": b
      ? [b.subject, b.unit, b.total_units, b.target_rounds].map(orDash).join("/")
      : "없음",
    "참고 지식": a.knowledge.join(",") || "없음",
    "마무리": String(a.wrapUp),
  };
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const seconds = (ms: number | null): string => ms === null ? "-" : (ms / 1000).toFixed(2);
const tokens = (n: number | null): string => n === null ? "-" : String(Math.round(n));

interface Run {
  sample: string;
  spec: RunSpec;
  // 0부터
  rep: number;
  ms: number;
  ok: boolean;
  error: string | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  fields: Fields | null;
  // 모델 원문 JSON. --out으로 저장할 때만 쓴다
  raw: string | null;
  // 모델이나 effort를 받지 않는다는 거절을 받았다. 이 실행의 나머지 호출을 건너뛴다
  rejected: boolean;
  // 앞서 거절당해 호출하지 않았다
  skipped: boolean;
}

// 오류 문구에 키가 섞여 나가지 않게 가린다
function errorText(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  return message.replace(/sk-[\w*.-]+/g, "sk-***").slice(0, 160);
}

// 모델이나 값을 받지 않는다는 문구. 모델 이름·effort 값이 달라져도 잡히게 넓게 둔다
const REJECTED_PATTERN =
  /unsupported|not supported|does not exist|not found|no access|not have access|reasoning|effort/i;

// 모델·값을 받지 않는 거절(400·403·404)이면 이 실행 전체를 건너뛸 근거로 본다.
// 429·5xx·타임아웃 같은 일시 오류와 그 밖의 400(스키마 등)은 그 호출만 실패다
function isRejection(e: unknown): boolean {
  if (!(e instanceof OpenAI.APIError)) return false;
  if (e.status !== 400 && e.status !== 403 && e.status !== 404) return false;
  return e.code === "model_not_found" || REJECTED_PATTERN.test(e.message);
}

async function callOnce(client: OpenAI, sample: Sample, spec: RunSpec, rep: number): Promise<Run> {
  const base = {
    sample: sample.name,
    spec,
    rep,
    outputTokens: null,
    reasoningTokens: null,
    fields: null,
    raw: null,
    rejected: false,
    skipped: false,
  };
  const start = performance.now();
  try {
    const response = await client.responses.create({
      model: spec.model,
      // 추론 모델이 아니면 reasoning을 보내는 것만으로 거절될 수 있어 키 자체를 뺀다
      ...(spec.effort ? { reasoning: { effort: spec.effort } } : {}),
      max_output_tokens: MAX_OUTPUT_TOKENS,
      instructions: analysisInstructions(
        BOOKS,
        TODAY,
        sample.pending ? { book: sample.pending } : null,
        sample.asked ?? null,
        sample.contents.length > 1,
      ),
      input: bundleInput(sample.contents),
      text: {
        format: {
          type: "json_schema",
          name: "chat_analysis",
          strict: true,
          schema: ANALYSIS_SCHEMA,
        },
      },
    }, REQUEST_OPTIONS);
    const ms = performance.now() - start;
    const usage = {
      outputTokens: response.usage?.output_tokens ?? null,
      reasoningTokens: response.usage?.output_tokens_details?.reasoning_tokens ?? null,
    };
    if (response.status !== "completed") {
      return { ...base, ...usage, ms, ok: false, error: `analyze_${response.status ?? "unknown"}` };
    }
    const raw = response.output_text;
    const analysis = parseAnalysis(JSON.parse(raw), BOOKS);
    return { ...base, ...usage, ms, ok: true, error: null, fields: toFields(analysis), raw };
  } catch (e) {
    return { ...base, ms: performance.now() - start, ok: false, error: errorText(e), rejected: isRejection(e) };
  }
}

function readApiKey(): string {
  const envPath = fileURLToPath(new URL("../supabase/functions/.env", import.meta.url));
  let fileText = "";
  try {
    fileText = readFileSync(envPath, "utf8");
  } catch {
    // 파일이 없으면 환경 변수를 본다
  }
  const match = fileText.match(/^\s*OPENAI_API_KEY\s*=\s*(.*?)\s*$/m);
  const fromFile = match?.[1].replace(/^(["'])(.*)\1$/, "$2");
  const key = fromFile || process.env.OPENAI_API_KEY;
  if (!key) {
    console.error("OPENAI_API_KEY를 찾지 못했어요. supabase/functions/.env에 넣어 주세요.");
    process.exit(1);
  }
  return key;
}

// "모델:effort,..."를 실행 목록으로. 모델 이름에 ':'가 있어도 마지막 ':' 뒤를 effort로 본다. 같은 실행은 한 번만
function parseSpecs(text: string): RunSpec[] | string {
  const specs: RunSpec[] = [];
  for (const item of text.split(",").map((s) => s.trim()).filter(Boolean)) {
    const colon = item.lastIndexOf(":");
    const model = colon > 0 ? item.slice(0, colon).trim() : "";
    const effortText = colon > 0 ? item.slice(colon + 1).trim() : "";
    const known = effortText === NO_REASONING || (EFFORT_NAMES as readonly string[]).includes(effortText);
    if (!model || !known) return `${item} (형식: 모델:effort, effort는 ${[...EFFORT_NAMES, NO_REASONING].join("|")})`;
    const label = `${model}:${effortText}`;
    if (specs.some((s) => s.label === label)) continue;
    specs.push({ label, model, effort: effortText === NO_REASONING ? null : (effortText as Effort) });
  }
  return specs.length > 0 ? specs : "비어 있어요";
}

function parseOptions(): { specs: RunSpec[]; repeat: number; out: string | null } {
  let values;
  try {
    ({ values } = parseArgs({
      args: process.argv.slice(2),
      options: {
        runs: { type: "string", default: DEFAULT_RUNS },
        repeat: { type: "string", default: String(DEFAULT_REPEAT) },
        out: { type: "string" },
        help: { type: "boolean", default: false },
      },
      strict: true,
    }));
  } catch (e) {
    console.error(`${errorText(e)}\n${USAGE}`);
    process.exit(1);
  }
  if (values.help) {
    console.log(`${USAGE}\n  --runs     비교할 모델:effort 목록(쉼표로 구분). 첫 항목이 기준이다. effort ${NO_REASONING}는 reasoning을 보내지 않는다`);
    console.log(`             기본 ${DEFAULT_RUNS}`);
    console.log(`  --repeat   표본마다 반복 횟수(기본 ${DEFAULT_REPEAT}, 최대 ${MAX_REPEAT})`);
    console.log("  --out      결과 원문 JSON을 쓸 파일 경로(저장소 밖 권장, 없으면 파일을 만들지 않는다)");
    process.exit(0);
  }

  const specs = parseSpecs(values.runs);
  if (typeof specs === "string") {
    console.error(`--runs 값이 올바르지 않아요: ${specs}\n${USAGE}`);
    process.exit(1);
  }
  const repeat = Number(values.repeat);
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > MAX_REPEAT) {
    console.error(`--repeat는 1~${MAX_REPEAT}의 정수예요.\n${USAGE}`);
    process.exit(1);
  }
  return { specs, repeat, out: values.out ?? null };
}

function printSpeedTable(specs: RunSpec[], runs: Run[]) {
  const baseLabel = specs[0].label;
  const baseline = median(runs.filter((r) => r.spec.label === baseLabel && r.ok).map((r) => r.ms));
  const rows = specs.map((spec) => {
    const mine = runs.filter((r) => r.spec.label === spec.label);
    const ok = mine.filter((r) => r.ok);
    const times = ok.map((r) => r.ms);
    const med = median(times);
    return {
      "모델": spec.model,
      "effort": spec.effort ?? NO_REASONING,
      "호출": mine.length,
      "실패": mine.length - ok.length,
      "시간 중앙값(초)": seconds(med),
      "시간 최대(초)": seconds(times.length ? Math.max(...times) : null),
      [`${baseLabel} 대비(초)`]: med !== null && baseline !== null ? seconds(med - baseline) : "-",
      "출력 토큰 중앙값": tokens(median(ok.flatMap((r) => r.outputTokens ?? []))),
      "생각 토큰 중앙값": tokens(median(ok.flatMap((r) => r.reasoningTokens ?? []))),
    };
  });
  console.log(`\n## 속도 (성공한 호출만, 시간은 응답까지 걸린 시간, 기준 ${baseLabel})`);
  console.table(rows);
}

function printFailures(runs: Run[]) {
  const failed = runs.filter((r) => !r.ok);
  if (failed.length === 0) return;
  console.log("\n## 실패 목록");
  for (const r of failed.filter((x) => !x.skipped)) {
    console.log(`- ${r.spec.label} / ${r.sample} / ${r.rep + 1}번째: ${r.error}`);
  }
  // 거절당한 실행은 나머지 호출을 건너뛰어 실패로 센다. 목록은 한 줄로 줄인다
  for (const label of new Set(failed.filter((x) => x.skipped).map((x) => x.spec.label))) {
    const count = failed.filter((x) => x.skipped && x.spec.label === label).length;
    console.log(`- ${label}: 모델이나 effort를 받지 않아 나머지 ${count}번은 호출하지 않고 실패로 셈`);
  }
}

interface PairResult {
  sample: Sample;
  label: string;
  rep: number;
  labels: FieldLabel[];
  // 핵심 표본에서 핵심 필드가 달라졌다
  core: boolean;
  detail: string;
}

// 필드 묶음 전체를 한 문자열로 만든다. 최빈값을 셀 때 같은 묶음인지 보는 데 쓴다
const fieldsKey = (f: Fields): string => FIELD_LABELS.map((l) => f[l]).join("\u0001");

// 표본별 기준 실행 반복 결과의 최빈값(필드 묶음 단위). 동률이면 먼저 나온(반복 번호가 작은) 것을 쓴다
function baselineFields(runs: Run[], baseLabel: string, sample: string): Fields | null {
  const mine = runs
    .filter((r) => r.sample === sample && r.spec.label === baseLabel && r.ok)
    .sort((a, b) => a.rep - b.rep);
  const counts = new Map<string, { fields: Fields; count: number }>();
  for (const r of mine) {
    if (!r.fields) continue;
    const key = fieldsKey(r.fields);
    const entry = counts.get(key);
    if (entry) entry.count++;
    else counts.set(key, { fields: r.fields, count: 1 });
  }
  let best: { fields: Fields; count: number } | null = null;
  for (const entry of counts.values()) {
    if (!best || entry.count > best.count) best = entry;
  }
  return best?.fields ?? null;
}

// 실행의 성공한 호출마다 기준과 견준다. 기준이 없는 표본은 건너뛴다
function compareRun(runs: Run[], label: string, baselines: Map<string, Fields>) {
  let pairs = 0;
  const results: PairResult[] = [];
  for (const sample of SAMPLES) {
    const ref = baselines.get(sample.name);
    if (!ref) continue;
    const mine = runs.filter((r) => r.sample === sample.name && r.spec.label === label && r.ok);
    for (const run of mine) {
      if (!run.fields) continue;
      pairs++;
      const fields = run.fields;
      const labels = FIELD_LABELS.filter((l) => ref[l] !== fields[l]);
      if (labels.length === 0) continue;
      results.push({
        sample,
        label,
        rep: run.rep,
        labels,
        core: Boolean(sample.critical) && labels.some(isCoreLabel),
        detail: labels.map((l) => `${isCoreLabel(l) ? "" : "(보조) "}${l}: ${ref[l]} -> ${fields[l]}`).join("; "),
      });
    }
  }
  return { pairs, results };
}

const percent = (n: number, total: number): string => total === 0 ? "-" : `${((n / total) * 100).toFixed(1)}%`;

// 기준은 표본별 기준 실행(첫 항목) 반복 결과의 최빈값이다. 기준 실행도 같은 기준과 견줘 그 불일치율을 흔들림 기준선으로 쓴다
function printDifferences(specs: RunSpec[], runs: Run[], repeat: number) {
  const baseLabel = specs[0].label;
  console.log("\n## 결과 차이");
  const baselines = new Map<string, Fields>();
  for (const sample of SAMPLES) {
    const fields = baselineFields(runs, baseLabel, sample.name);
    if (fields) baselines.set(sample.name, fields);
  }
  if (baselines.size === 0) {
    console.log(`기준 없음: ${baseLabel}의 성공한 결과가 없어 비교하지 못했어요.`);
    return;
  }
  console.log(`기준: 표본별 ${baseLabel} 반복 결과의 최빈값(필드 묶음 단위, 동률이면 먼저 나온 값). 성공한 호출만 견줘요.`);
  console.log(`핵심 필드: ${CORE_LABELS.join(", ")} / 보조 필드: ${AUX_LABELS.join(", ")}`);
  if (repeat === 1) console.log(`반복이 1번이라 ${baseLabel}는 늘 기준과 같아 흔들림을 알 수 없어요.`);

  const compared = specs.map((spec) => ({ spec, ...compareRun(runs, spec.label, baselines) }));

  console.log("\n### 달라진 쌍 (핵심 차이 = 핵심 표본 x 핵심 필드)");
  console.table(compared.map(({ spec, pairs, results }) => ({
    "모델": spec.model,
    "effort": spec.effort ?? NO_REASONING,
    "비교": spec.label === baseLabel ? "기준 흔들림" : `vs ${baseLabel} 최빈값`,
    "쌍": pairs,
    "달라진 쌍": results.length,
    "비율": percent(results.length, pairs),
    "핵심 차이 쌍": results.filter((r) => r.core).length,
  })));

  console.log("\n### 필드별 차이 건수 (쌍 단위)");
  console.table(compared.map(({ spec, results }) => {
    const row: Record<string, string | number> = { "실행": spec.label };
    for (const label of FIELD_LABELS) {
      row[isCoreLabel(label) ? label : `(보조) ${label}`] = results.filter((r) => r.labels.includes(label)).length;
    }
    return row;
  }));

  for (const { spec, results } of compared) {
    if (results.length === 0) continue;
    console.log(`\n### ${spec.label}: 달라진 경우`);
    for (const r of results) {
      console.log(`- ${r.sample.name} (${r.rep + 1}번째)${r.core ? " [핵심]" : ""}: ${r.detail}`);
    }
  }
}

// 결과 원문을 파일로 쓴다. 실패해도 표는 화면에 나오게 오류만 알린다
function writeOut(path: string | null, specs: RunSpec[], repeat: number, runs: Run[]) {
  if (!path) return;
  const payload = { today: TODAY, specs, repeat, samples: SAMPLES, runs };
  try {
    writeFileSync(path, JSON.stringify(payload, null, 2), "utf8");
    console.log(`결과 원문을 ${path}에 썼어요.`);
  } catch (e) {
    console.error(`--out 파일을 쓰지 못했어요: ${errorText(e)}`);
  }
}

// 시작하기 전에 --out 경로에 쓸 수 있는지 본다. 긴 호출이 끝난 뒤에 실패하지 않게 한다(파일은 없으면 만들고, 있으면 그대로 둔다)
function assertWritable(path: string) {
  try {
    closeSync(openSync(path, "a"));
  } catch (e) {
    console.error(`--out 경로에 쓸 수 없어요: ${errorText(e)}`);
    process.exit(1);
  }
}

const options = parseOptions();
if (options.out) assertWritable(options.out);
const client = new OpenAI({ apiKey: readApiKey() });
const baseLabel = options.specs[0].label;
const total = SAMPLES.length * options.specs.length * options.repeat;
console.log(
  `기준 ${baseLabel}, 실행 ${options.specs.map((s) => s.label).join(", ")}, 표본 ${SAMPLES.length}개 x ${options.repeat}번 = 호출 ${total}번`,
);

// 하나씩 순차로 부른다. 실행 순서는 (반복 + 표본 번호)만큼 돌려, 한 실행이 늘 먼저 불리지 않게 한다
const runs: Run[] = [];
const rejectedLabels = new Set<string>();
for (let rep = 0; rep < options.repeat; rep++) {
  for (const [sampleIndex, sample] of SAMPLES.entries()) {
    for (let k = 0; k < options.specs.length; k++) {
      const spec = options.specs[(k + rep + sampleIndex) % options.specs.length];
      let run: Run;
      if (rejectedLabels.has(spec.label)) {
        run = {
          sample: sample.name,
          spec,
          rep,
          ms: 0,
          ok: false,
          error: "run_rejected",
          outputTokens: null,
          reasoningTokens: null,
          fields: null,
          raw: null,
          rejected: false,
          skipped: true,
        };
      } else {
        run = await callOnce(client, sample, spec, rep);
        if (run.rejected) {
          if (spec.label === baseLabel) {
            runs.push(run);
            if (process.stderr.isTTY) process.stderr.write("\n");
            writeOut(options.out, options.specs, options.repeat, runs);
            console.error(`기준 없음: ${baseLabel}를 모델이 받지 않아 비교할 수 없어요. ${run.error}`);
            process.exit(1);
          }
          rejectedLabels.add(spec.label);
        }
      }
      runs.push(run);
      // 터미널이 아니면(로그로 모을 때) 한 바퀴마다 한 줄만 남긴다
      if (process.stderr.isTTY) process.stderr.write(`\r진행 ${runs.length}/${total}`);
    }
  }
  if (!process.stderr.isTTY) console.error(`진행 ${runs.length}/${total}`);
}
if (process.stderr.isTTY) process.stderr.write("\n");

// 원문은 표보다 먼저 쓴다. 표 출력에서 문제가 나도 호출 결과는 남는다
writeOut(options.out, options.specs, options.repeat, runs);
printSpeedTable(options.specs, runs);
printFailures(runs);
printDifferences(options.specs, runs, options.repeat);
