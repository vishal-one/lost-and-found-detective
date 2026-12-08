import { NextResponse } from "next/server";
import { confirmHandover } from "@/agents/recoveryCoordinator";
import { RecoveryConfirmRequestSchema } from "@/schemas/detective";

/**
 * Validates a 4-digit OTP / recovery ticket, marks the item RECOVERED,
 * archives it from the public feed, and awards +50 Campus Karma to the Finder.
 */
export async function POST(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = RecoveryConfirmRequestSchema.safeParse(body);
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
    const handoff = await confirmHandover(parsed.data.recovery_id, parsed.data.otp);
    return NextResponse.json({
      status: handoff.status,
      handoff,
      finder_karma_awarded: handoff.karma_awarded ?? 50,
      message: "Recovery confirmed via OTP and Finder awarded +50 Campus Karma.",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Recovery OTP confirmation failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
