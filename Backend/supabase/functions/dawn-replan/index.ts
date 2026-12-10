// [dawn-replan] pg_cron이 매시 10분에 pg_net으로 호출한다(마이그레이션 dawn_replan_schedule).
// 사용자 시간대로 새벽 2~3시대이고 오늘 공부 날짜에 아직 나누지 않은 사용자만 골라 계획을 다시 나눈다.
// 호출자는 사용자 JWT가 없어서 x-dawn-replan-secret 헤더의 비밀 값(DAWN_REPLAN_SECRET)으로 확인한다.
// 서비스 권한 클라이언트(RLS 우회)는 프로필 목록 조회, 계획 교체, last_replanned_on 갱신에만 쓴다.

import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";
import { replan } from "../_shared/replan.ts";
import { type ReplanCandidate, runDawnReplan } from "./run.ts";
import { secretMatches } from "./secret.ts";

// Supabase API의 기본 최대 줄 수
const MAX_PROFILE_ROWS = 1000;

export default {
  // 비밀 값으로 직접 확인하므로 withSupabase의 인증은 끈다
  fetch: withSupabase({ auth: "none" }, async (req, ctx) => {
    const started = performance.now();
    const provided = req.headers.get("x-dawn-replan-secret");
    if (!await secretMatches(provided, Deno.env.get("DAWN_REPLAN_SECRET"))) {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }

    const admin = ctx.supabaseAdmin;
    const { data, error } = await admin
      .from("profiles")
      .select("id, timezone, last_replanned_on");
    if (error) {
      console.error(
        JSON.stringify({
          call: "dawn_replan_profiles_error",
          error: error.message,
        }),
      );
      return Response.json({ error: "profiles_failed" }, { status: 500 });
    }

    // PostgREST 기본 max-rows(1000)에 걸려 잘렸을 수 있다. 분할 조회는 아직 하지 않고 알리기만 한다
    if (data.length >= MAX_PROFILE_ROWS) {
      console.warn(JSON.stringify({
        call: "dawn_replan_truncated",
        rows: data.length,
        // 1000줄에서 잘렸다면 나머지 사용자는 이 실행에서 처리되지 않는다
        note: "처리되지 않은 사용자가 있을 수 있음",
      }));
    }

    const summary = await runDawnReplan(
      data as ReplanCandidate[],
      new Date(),
      {
        replanUser: async (id) => {
          await replan(admin, id, { writer: "service" });
        },
        markDone: async (id, studyDay) => {
          const { error: markError } = await admin
            .from("profiles")
            .update({ last_replanned_on: studyDay })
            .eq("id", id);
          if (markError) throw new Error(markError.message);
        },
        // 사용자 id·교재 이름이 섞이지 않도록 오류 문구만 남긴다
        onError: (e) =>
          console.error(JSON.stringify({
            call: "dawn_replan_error",
            error: e instanceof Error ? e.message : String(e),
          })),
      },
    );

    console.log(JSON.stringify({
      call: "dawn_replan",
      ...summary,
      ms: Math.round(performance.now() - started),
    }));
    return Response.json(summary);
  }),
};
