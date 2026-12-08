import { NextResponse } from "next/server";
import { z } from "zod";
import { processNewItemPipeline } from "@/agents/orchestrator";
import { CreateItemRequestSchema, ReportTypeEnum } from "@/schemas/detective";
import { isGeminiConfigured } from "@/services/env";
import {
  computeDeterministicDemoEmbedding,
  cosineSimilarity,
  generateMultimodalEmbedding,
} from "@/services/geminiClient";
import { stripPrivateEvidence } from "@/services/piiRedactor";
import { checkRateLimit, getRateLimitIdentifier } from "@/services/rateLimit";
import { getStore } from "@/services/store";

const ItemsQuerySchema = z.object({
  type: ReportTypeEnum.optional(),
  q: z.string().trim().max(200).optional(),
  zone: z.string().trim().max(80).optional(),
  include_traces: z.enum(["true", "false"]).optional(),
});

/**
 * Lists spoiler-free public items (`items` collection only, never `items_private`).
 * Supports `?type=FOUND|LOST`, `?q=<semantic query>`, `?zone=<zone_id>`, and `?include_traces=true`.
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const url = new URL(request.url);
    const parsedQuery = ItemsQuerySchema.safeParse({
      type: url.searchParams.get("type") ?? undefined,
      q: url.searchParams.get("q") ?? undefined,
      zone: url.searchParams.get("zone") ?? undefined,
      include_traces: url.searchParams.get("include_traces") ?? undefined,
    });

    if (!parsedQuery.success) {
      return NextResponse.json(
        {
          error: "Invalid query parameters.",
          issues: parsedQuery.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
        { status: 400 },
      );
    }

    const { type, q, zone, include_traces } = parsedQuery.data;
    const store = getStore();
    let items = (await store.listPublicItems()).map(stripPrivateEvidence);

    if (type) {
      items = items.filter((item) => item.report_type === type);
    }
    if (zone) {
      items = items.filter((item) => item.zone_id === zone);
    }

    if (q && q.length > 0) {
      let queryVec: number[];
      if (isGeminiConfigured()) {
        try {
          queryVec = await generateMultimodalEmbedding({ text: q });
        } catch {
          queryVec = computeDeterministicDemoEmbedding(q);
        }
      } else {
        queryVec = computeDeterministicDemoEmbedding(q);
      }

      const lowerQ = q.toLowerCase();
      const scored = await Promise.all(
        items.map(async (item) => {
          const ev = await store.getPrivateEvidence(item.id);
          const vecSim = ev ? cosineSimilarity(queryVec, ev.embedding) : 0;
          const lexicalBoost =
            item.public_summary.title.toLowerCase().includes(lowerQ) ||
            item.public_summary.clean_description.toLowerCase().includes(lowerQ)
              ? 0.25
              : 0;
          return { item, score: vecSim + lexicalBoost };
        }),
      );

      items = scored
        .filter((s) => s.score > 0.08)
        .sort((a, b) => b.score - a.score)
        .map((s) => s.item);
    }

    const traces = include_traces === "true" ? await store.listAgentTraces() : undefined;

    return NextResponse.json({
      items,
      store_mode: store.mode,
      ...(traces ? { traces } : {}),
    });
  } catch {
    return NextResponse.json(
      { error: "Unable to query public items at this time." },
      { status: 500 },
    );
  }
}

/**
 * Processes multimodal Lost/Found item intake via the Multi-Agent Orchestrator:
 * Forensic Intake -> PII Redaction -> Embedding -> Spatio-Temporal Matcher -> Triage.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const rate = checkRateLimit(`intake:${getRateLimitIdentifier(request)}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded for AI intake. Please wait before retrying." },
      {
        status: 429,
        headers: {
          "Retry-After": String(rate.retryAfterSeconds),
          "X-RateLimit-Remaining": "0",
        },
      },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = CreateItemRequestSchema.safeParse(body);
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
    const result = await processNewItemPipeline(parsed.data);
    const sanitized = stripPrivateEvidence(result.item);

    return NextResponse.json(
      {
        item: sanitized,
        pii_redacted_count: sanitized.pii_redacted_count,
        matches: result.matches,
        proactive_alert: result.triage.proactiveOcrAlert ?? result.triage.matchAlerts[0] ?? null,
        cctv_slip: result.triage.cctvSlip,
        traces: result.traces,
        triage: result.triage,
        correlation_id: result.correlationId,
        agent_traces: result.traces,
        trace: {
          ai_provider: result.provider,
          unified_vision_call: true,
          embedding_computed: true,
          pii_boxes_redacted: sanitized.pii_redacted_count,
          matches_found: result.matches.length,
        },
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
      { error: "Unexpected error during item intake processing." },
      { status: 500 },
    );
  }
}
