import { NextResponse } from "next/server";
import { processVerificationPipeline } from "@/agents/orchestrator";
import { scheduleHandover } from "@/agents/recoveryCoordinator";
import { VerifyRespondRequestSchema, type HandoffRecord } from "@/schemas/detective";
import { checkRateLimit, getRateLimitIdentifier } from "@/services/rateLimit";
import { getStore } from "@/services/store";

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
    const store = getStore();
    const existingSession = await store.getVerificationSession(parsed.data.verification_id);
    if (!existingSession) {
      return NextResponse.json({ error: "Verification session not found." }, { status: 404 });
    }
    if (existingSession.found_item_id !== parsed.data.found_item_id) {
      return NextResponse.json(
        { error: "Verification session does not match found_item_id." },
        { status: 400 },
      );
    }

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
        const rawTicket = await scheduleHandover({
          verificationId: session.id,
          foundItemId: session.found_item_id,
          claimantUid: session.claimant_uid,
          scheduledSlot: "Today, Next Available Security Desk Window",
        });
        const cleanTicket = { ...rawTicket };
        delete cleanTicket.otp_hash;
        recoveryTicket = cleanTicket;
      } catch {
        // Keep verification result intact if ticket creation encounters transient state
      }
    }

    const failedElectronics = await store.getFailedClaimsCount(session.claimant_uid, "ELECTRONICS");
    const attemptsRemaining = session.account_flagged
      ? 0
      : Math.max(0, 3 - failedElectronics);

    const lastDetectiveMsg = [...session.messages].reverse().find((m) => m.role === "detective");
    // Strip admin-only comparison note from claimant response so sealed clues never leak
    const { admin_comparison: _omit, ...safeSession } = session;

    return NextResponse.json(
      {
        verdict: safeSession.status,
        confidence_score: safeSession.confidence_score,
        attempts_remaining: attemptsRemaining,
        rubric_scores: safeSession.rubric_scores ?? null,
        feedback: lastDetectiveMsg?.content ?? "",
        recovery_ticket: recoveryTicket,
        traces: result.traces,
        session: safeSession,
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
