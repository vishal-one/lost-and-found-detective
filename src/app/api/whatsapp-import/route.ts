import { NextResponse } from "next/server";
import { processWhatsAppImportPipeline } from "@/agents/orchestrator";
import { WhatsAppImportRequestSchema } from "@/schemas/detective";
import { stripPrivateEvidence } from "@/services/piiRedactor";
import { checkRateLimit, getRateLimitIdentifier } from "@/services/rateLimit";

/**
 * Filters unstructured campus WhatsApp exports via `parseWhatsAppChaos()`, creates structured
 * Lost/Found records, runs autonomous matching, and returns ignored counts and instant matches.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const rate = checkRateLimit(`whatsapp-import:${getRateLimitIdentifier(request)}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded for WhatsApp import." },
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

  try {
    const { raw_chat, default_zone, reporter_uid } = parsed.data;
    const result = await processWhatsAppImportPipeline(raw_chat, default_zone, reporter_uid);
    const extractedItems = result.items.map(stripPrivateEvidence);

    return NextResponse.json(
      {
        ignored_messages_count: result.ignoredMessagesCount,
        extracted_items: extractedItems,
        instant_matches: result.instantMatches,
        traces: result.traces,
        imported_count: result.importedCount,
        items: extractedItems,
        matches_found: result.matchesFound,
        provider: result.provider,
        correlation_id: result.correlationId,
      },
      {
        status: 201,
        headers: {
          "X-RateLimit-Remaining": String(rate.remaining),
        },
      },
    );
  } catch {
    return NextResponse.json(
      { error: "Unexpected error during WhatsApp chat import." },
      { status: 500 },
    );
  }
}
