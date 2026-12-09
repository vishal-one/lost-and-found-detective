import { NextResponse } from "next/server";
import { z } from "zod";
import { processNewItemPipeline } from "@/agents/orchestrator";
import { formatCategory } from "@/lib/formatters";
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

const QUERY_CACHE_TTL_MS = 10 * 60 * 1000;
const routeQueryCache = new Map<string, { vec: number[]; expiresAt: number }>();

const CONCEPT_GROUPS: readonly string[][] = [
  ["earbud", "earbuds", "airpod", "airpods", "headphone", "headphones", "audio", "tws", "buds"],
  ["wallet", "purse", "cardholder", "billfold", "cash"],
  ["id", "identity", "student", "smart", "badge", "card", "passport"],
  ["key", "keys", "keychain", "fob"],
  ["bottle", "flask", "hydroflask", "water"],
  ["calculator", "casio", "laptop", "macbook", "charger", "phone", "mobile", "electronics"],
];

function tokenMatchesText(token: string, text: string): boolean {
  if (text.includes(token)) return true;
  if (token.endsWith("s") && token.length > 3 && text.includes(token.slice(0, -1))) return true;
  return false;
}

function getConceptSynonyms(token: string): string[] {
  const matches: string[] = [];
  for (const group of CONCEPT_GROUPS) {
    if (group.some((term) => term === token || (token.endsWith("s") && term === token.slice(0, -1)))) {
      matches.push(...group);
    }
  }
  return matches;
}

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

    let queryCacheHeader: "HIT" | "MISS" | "NONE" = "NONE";

    if (q && q.length > 0) {
      const normalizedKey = q.toLowerCase().trim();
      const cached = routeQueryCache.get(normalizedKey);
      let queryVec: number[];
      if (cached && Date.now() <= cached.expiresAt) {
        queryVec = cached.vec;
        queryCacheHeader = "HIT";
      } else {
        queryCacheHeader = "MISS";
        if (isGeminiConfigured()) {
          try {
            queryVec = await generateMultimodalEmbedding({ text: q });
          } catch {
            queryVec = computeDeterministicDemoEmbedding(q);
          }
        } else {
          queryVec = computeDeterministicDemoEmbedding(q);
        }
        if (routeQueryCache.size >= 100) {
          const oldest = routeQueryCache.keys().next().value;
          if (oldest !== undefined) routeQueryCache.delete(oldest);
        }
        routeQueryCache.set(normalizedKey, {
          vec: queryVec,
          expiresAt: Date.now() + QUERY_CACHE_TTL_MS,
        });
      }

      const demoQueryVec = computeDeterministicDemoEmbedding(q);
      const lowerQ = normalizedKey;
      const queryTokens = lowerQ
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((t) => t.length >= 2);

      const scored = await Promise.all(
        items.map(async (item) => {
          const ev = await store.getPrivateEvidence(item.id);
          const vecSim = ev ? cosineSimilarity(queryVec, ev.embedding) : 0;
          const titleAndBrand = [
            item.public_summary.title,
            item.public_summary.brand_hint ?? "",
            formatCategory(item.public_summary.category),
          ]
            .join(" ")
            .toLowerCase();
          const searchable = [
            titleAndBrand,
            item.public_summary.clean_description,
            item.public_summary.primary_color,
            item.public_summary.category,
            item.zone_id.replace(/_/g, " "),
          ]
            .join(" ")
            .toLowerCase();

          // Fair baseline similarity across both seeded deterministic items and Gemini-uploaded items
          const detSim = cosineSimilarity(demoQueryVec, computeDeterministicDemoEmbedding(searchable));
          const semanticSim = Math.max(vecSim * 0.65, detSim * 0.9);

          const exactHit = searchable.includes(lowerQ);
          const tokenHits = queryTokens.filter((t) => tokenMatchesText(t, searchable)).length;
          const titleTokenHits = queryTokens.filter((t) => tokenMatchesText(t, titleAndBrand)).length;
          const allTokensMatched = queryTokens.length > 0 && tokenHits === queryTokens.length;
          const tokenRatio = queryTokens.length > 0 ? tokenHits / queryTokens.length : 0;

          const conceptHits = queryTokens.filter((t) => {
            if (tokenMatchesText(t, searchable)) return false;
            const synonyms = getConceptSynonyms(t);
            return synonyms.some((syn) => tokenMatchesText(syn, searchable));
          }).length;
          const conceptRatio = queryTokens.length > 0 ? conceptHits / queryTokens.length : 0;

          const lexicalBoost =
            (exactHit ? 0.9 : allTokensMatched ? 0.72 : tokenRatio * 0.25) +
            titleTokenHits * 0.14 +
            conceptRatio * 0.35;

          return {
            item,
            score: semanticSim + lexicalBoost,
            semanticSim,
            tokenHits,
            conceptHits,
            exactHit,
            allTokensMatched,
          };
        }),
      );

      const primaryFiltered = scored
        .filter(
          (s) =>
            s.exactHit ||
            s.allTokensMatched ||
            s.tokenHits > 0 ||
            s.conceptHits > 0 ||
            s.semanticSim >= 0.32,
        )
        .sort((a, b) => b.score - a.score);

      items = (
        primaryFiltered.length > 0
          ? primaryFiltered
          : scored.filter((s) => s.score > 0.14).sort((a, b) => b.score - a.score)
      ).map((s) => s.item);
    }

    const traces = include_traces === "true" ? await store.listAgentTraces() : undefined;

    return NextResponse.json(
      {
        items,
        store_mode: store.mode,
        ...(traces ? { traces } : {}),
      },
      {
        headers: {
          "X-Query-Cache": queryCacheHeader,
        },
      },
    );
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
