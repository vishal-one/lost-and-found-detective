import { NextResponse } from "next/server";
import { processVerificationPipeline } from "@/agents/orchestrator";
import { VerifyStartRequestSchema } from "@/schemas/detective";
import { checkRateLimit, getRateLimitIdentifier } from "@/services/rateLimit";
import { getStore } from "@/services/store";

/**
 * Initiates a spoiler-free Blind Verification session for a `found_item_id`.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const rate = checkRateLimit(`verify-start:${getRateLimitIdentifier(request)}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded for verification requests." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = VerifyStartRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400 },
    );
  }

  try {
    const claimantUid = parsed.data.claimant_uid ?? "demo-claimant";
    const store = getStore();
    const result = await processVerificationPipeline({
      mode: "START",
      foundItemId: parsed.data.found_item_id,
      claimantUid,
      lostItemId: parsed.data.lost_item_id,
    });

    const failedElectronics = await store.getFailedClaimsCount(claimantUid, "ELECTRONICS");
    const attemptsRemaining = result.session.account_flagged
      ? 0
      : Math.max(0, 3 - failedElectronics);

    return NextResponse.json(
      {
        verification_id: result.session.id,
        questions: result.session.questions_asked,
        attempts_remaining: attemptsRemaining,
        confidence_score: result.session.confidence_score,
        status: result.session.status,
        account_flagged: result.session.account_flagged ?? false,
        session: result.session,
        agent_traces: result.traces,
      },
      {
        status: 201,
        headers: {
          "X-RateLimit-Remaining": String(rate.remaining),
        },
      },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not start verification.";
    const status = message.toLowerCase().includes("not found") ? 404 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
