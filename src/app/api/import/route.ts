import { NextResponse } from "next/server";
import { processWhatsAppImportPipeline } from "@/agents/orchestrator";
import { WhatsAppImportRequestSchema } from "@/schemas/detective";
import { stripPrivateEvidence } from "@/services/piiRedactor";
import { checkRateLimit, getRateLimitIdentifier } from "@/services/rateLimit";

/**
 * Parses unstructured campus WhatsApp chat exports into structured Lost/Found reports,
 * runs autonomous matching, and records multi-agent traces.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const rate = checkRateLimit(`import:${getRateLimitIdentifier(request)}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded for chat import." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = WhatsAppImportRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400 },
    );
  }

  const { raw_chat, default_zone, reporter_uid } = parsed.data;
  const result = await processWhatsAppImportPipeline(raw_chat, default_zone, reporter_uid);

  return NextResponse.json(
    {
      imported_count: result.importedCount,
      items: result.items.map(stripPrivateEvidence),
      matches_found: result.matchesFound,
      provider: result.provider,
      correlation_id: result.correlationId,
      agent_traces: result.traces,
    },
    { status: 201 },
  );
}
