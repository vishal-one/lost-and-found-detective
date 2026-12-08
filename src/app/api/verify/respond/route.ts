import { NextResponse } from "next/server";
import { processVerificationPipeline } from "@/agents/orchestrator";
import { scheduleHandover } from "@/agents/recoveryCoordinator";
import { VerifyRespondRequestSchema, type HandoffRecord } from "@/schemas/detective";
import { checkRateLimit, getRateLimitIdentifier } from "@/services/rateLimit";

/**
 * Evaluates a claimant's blind verification answer and optional secondary proof.
 * When the verdict is `VERIFIED`, automatically invokes `recoveryCoordinator` to issue
 * a recovery ticket alongside the rubric breakdown.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const rate = checkRateLimit(`verify-respond:${getRateLimitIdentifier(request)}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded for verification responses." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = VerifyRespondRequestSchema.safeParse(body);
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
    const result = await processVerificationPipeline({
      mode: "RESPOND",
      verificationId: parsed.data.verification_id,
      answer: parsed.data.answer,
      secondaryProof: {
        note: parsed.data.secondary_proof_note,
        base64: parsed.data.secondary_proof_base64,
      },
    });

    const session = result.session;
    let recoveryTicket: HandoffRecord | undefined;

    if (session.status === "VERIFIED") {
      try {
        recoveryTicket = await scheduleHandover({
          verificationId: session.id,
          foundItemId: session.found_item_id,
          claimantUid: session.claimant_uid,
          scheduledSlot: "Today, Next Available Security Desk Window",
        });
      } catch {
        // Keep verification result intact if ticket creation encounters transient state
      }
    }

    const lastDetectiveMsg = [...session.messages].reverse().find((m) => m.role === "detective");

    return NextResponse.json(
      {
        verdict: session.status,
        confidence_score: session.confidence_score,
        rubric_scores: session.rubric_scores ?? null,
        feedback: lastDetectiveMsg?.content ?? "",
        recovery_ticket: recoveryTicket,
        traces: result.traces,
        session,
        agent_traces: result.traces,
      },
      {
        headers: {
          "X-RateLimit-Remaining": String(rate.remaining),
        },
      },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Verification response failed.";
    const status = message.toLowerCase().includes("not found") ? 404 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
