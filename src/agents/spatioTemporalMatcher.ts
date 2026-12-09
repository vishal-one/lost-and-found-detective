import { formatCategory } from "@/lib/formatters";
import {
  BatchVisualComparisonSchema,
  type MatchCandidate,
  type MatchScoreBreakdown,
  type PrivateItemEvidence,
  type PublicItem,
} from "@/schemas/detective";
import { computeDriftScore } from "@/services/campusGraph";
import {
  cosineSimilarity,
  defaultGeminiAdapter,
  type GeminiAdapter,
} from "@/services/geminiClient";
import { getStore, type DetectiveStore } from "@/services/store";

const THIRTY_MINUTES_MS = 30 * 60 * 1000;
const DEFAULT_MATCH_THRESHOLD = 0.65;

const BATCH_COMPARISON_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    candidates: {
      type: "array",
      items: {
        type: "object",
        properties: {
          candidate_id: { type: "string" },
          refined_visual_similarity: { type: "number" },
          micro_defect_overlap_note: { type: "string" },
        },
        required: ["candidate_id", "refined_visual_similarity", "micro_defect_overlap_note"],
      },
    },
  },
  required: ["candidates"],
};

export interface MatchScoreInput {
  visualSim: number;
  semanticSim: number;
  driftScore: number;
  hoursApart: number;
}

export interface MatchScoreResult {
  overallScore: number;
  timeCompatibility: number;
  breakdown: MatchScoreBreakdown;
}

/**
 * Pure deterministic scoring helper implementing the 4-factor Spatio-Temporal Matcher weights:
 * - Visual & Micro-Defect Similarity: 40%
 * - Semantic Description Match: 25%
 * - Campus Proximity & Drift Score: 20%
 * - Timestamp Compatibility (exponential decay over 168 hours): 15%
 */
export function calculateMatchScore(input: MatchScoreInput): MatchScoreResult {
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const visual = clamp01(input.visualSim);
  const semantic = clamp01(input.semanticSim);
  const drift = clamp01(input.driftScore);
  const safeHours = Math.max(0, input.hoursApart);
  const timeCompatibility = Number(Math.exp(-safeHours / 168).toFixed(4));

  const overall = Number(
    (visual * 0.4 + semantic * 0.25 + drift * 0.2 + timeCompatibility * 0.15).toFixed(4),
  );

  return {
    overallScore: overall,
    timeCompatibility,
    breakdown: {
      visual_similarity: Number(visual.toFixed(4)),
      semantic_similarity: Number(semantic.toFixed(4)),
      drift_score: Number(drift.toFixed(4)),
      time_compatibility: timeCompatibility,
    },
  };
}

function computeAttributeOverlap(
  lost: PublicItem,
  found: PublicItem,
): {
  score: number;
  reasons: string[];
} {
  let score = 0;
  const reasons: string[] = [];

  if (lost.public_summary.category === found.public_summary.category) {
    score += 0.55;
    reasons.push(`Category alignment (${formatCategory(lost.public_summary.category)})`);
  }

  const lostColor = lost.public_summary.primary_color.toLowerCase();
  const foundColor = found.public_summary.primary_color.toLowerCase();
  if (
    lostColor === foundColor ||
    lostColor.includes(foundColor) ||
    foundColor.includes(lostColor)
  ) {
    score += 0.25;
    reasons.push(`Color match (${found.public_summary.primary_color})`);
  }

  const lostBrand = lost.public_summary.brand_hint?.toLowerCase();
  const foundBrand = found.public_summary.brand_hint?.toLowerCase();
  if (
    lostBrand &&
    foundBrand &&
    (lostBrand.includes(foundBrand) || foundBrand.includes(lostBrand))
  ) {
    score += 0.2;
    reasons.push(`Brand match (${found.public_summary.brand_hint})`);
  }

  return { score: Math.min(1, score), reasons };
}

function computeFingerprintOverlap(evA: PrivateItemEvidence, evB: PrivateItemEvidence): number {
  const tokensA = new Set(
    [
      ...evA.hidden_fingerprint.micro_defects,
      ...evA.hidden_fingerprint.distinctive_markers,
      ...evA.hidden_fingerprint.contents_visible,
    ]
      .join(" ")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 3),
  );

  const tokensB = new Set(
    [
      ...evB.hidden_fingerprint.micro_defects,
      ...evB.hidden_fingerprint.distinctive_markers,
      ...evB.hidden_fingerprint.contents_visible,
    ]
      .join(" ")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 3),
  );

  if (tokensA.size === 0 || tokensB.size === 0) {
    return 0;
  }

  let shared = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) {
      shared += 1;
    }
  }
  return Number((shared / Math.max(1, Math.min(tokensA.size, tokensB.size))).toFixed(3));
}

export interface SpatioTemporalMatcherOptions {
  store?: DetectiveStore;
  gemini?: GeminiAdapter;
  threshold?: number;
}

/**
 * Agent 2 (Spatio-Temporal Matcher):
 * Queries opposite-type OPEN/MATCHED items, enforces hard causality (`found >= lost - 30m`),
 * evaluates top-5 candidates via batched Gemini micro-defect comparison when available,
 * and returns ranked matches >= threshold (default 65%).
 */
export async function runSpatioTemporalMatching(
  anchorItem: PublicItem,
  anchorEvidence: PrivateItemEvidence,
  options: SpatioTemporalMatcherOptions = {},
): Promise<MatchCandidate[]> {
  const store = options.store ?? getStore();
  const gemini = options.gemini ?? defaultGeminiAdapter;
  const threshold = options.threshold ?? DEFAULT_MATCH_THRESHOLD;

  const allItems = await store.listPublicItems(false);
  const oppositeType = anchorItem.report_type === "LOST" ? "FOUND" : "LOST";
  const pool = allItems.filter(
    (item) =>
      item.id !== anchorItem.id && item.report_type === oppositeType && item.status !== "RECOVERED",
  );

  interface IntermediateCandidate {
    lostItem: PublicItem;
    foundItem: PublicItem;
    lostEvidence: PrivateItemEvidence;
    foundEvidence: PrivateItemEvidence;
    semanticSim: number;
    baselineVisualSim: number;
    driftScore: number;
    driftPath: string[];
    driftReason: string;
    hoursApart: number;
    attrReasons: string[];
  }

  const causalCandidates: IntermediateCandidate[] = [];

  for (const candidate of pool) {
    const candidateEvidence = await store.getPrivateEvidence(candidate.id);
    if (!candidateEvidence) {
      continue;
    }

    const lostItem = anchorItem.report_type === "LOST" ? anchorItem : candidate;
    const foundItem = anchorItem.report_type === "FOUND" ? anchorItem : candidate;
    const lostEvidence = anchorItem.report_type === "LOST" ? anchorEvidence : candidateEvidence;
    const foundEvidence = anchorItem.report_type === "FOUND" ? anchorEvidence : candidateEvidence;

    const lostMs = Date.parse(lostItem.event_timestamp);
    const foundMs = Date.parse(foundItem.event_timestamp);

    // HARD CAUSALITY FILTER: item cannot be found more than 30 minutes before it was lost
    if (Number.isFinite(lostMs) && Number.isFinite(foundMs)) {
      if (foundMs < lostMs - THIRTY_MINUTES_MS) {
        continue;
      }
    }

    const hoursApart =
      Number.isFinite(lostMs) && Number.isFinite(foundMs)
        ? Math.max(0, (foundMs - lostMs) / (1000 * 60 * 60))
        : 12;

    const semanticSim = cosineSimilarity(anchorEvidence.embedding, candidateEvidence.embedding);
    const attr = computeAttributeOverlap(lostItem, foundItem);
    const microOverlap = computeFingerprintOverlap(lostEvidence, foundEvidence);
    const baselineVisualSim = Number(
      Math.min(1, semanticSim * 0.45 + attr.score * 0.35 + microOverlap * 0.35).toFixed(3),
    );
    const drift = computeDriftScore(lostItem.zone_id, foundItem.zone_id);

    causalCandidates.push({
      lostItem,
      foundItem,
      lostEvidence,
      foundEvidence,
      semanticSim,
      baselineVisualSim,
      driftScore: drift.score,
      driftPath: drift.path,
      driftReason: drift.reason,
      hoursApart,
      attrReasons: attr.reasons,
    });
  }

  // Sort by preliminary vector+visual score and take top 5 for batched micro-defect comparison
  causalCandidates.sort((a, b) => b.semanticSim - a.semanticSim);
  const topFive = causalCandidates.slice(0, 5);

  const refinedVisualMap = new Map<string, { sim: number; note: string }>();
  if (topFive.length > 0 && gemini.isConfigured()) {
    try {
      const comparisonInput = topFive.map((c) => ({
        candidate_id: `${c.lostItem.id}__${c.foundItem.id}`,
        lost_summary: c.lostItem.public_summary,
        lost_fingerprint: c.lostEvidence.hidden_fingerprint,
        found_summary: c.foundItem.public_summary,
        found_fingerprint: c.foundEvidence.hidden_fingerprint,
      }));

      const batchResult = await gemini.generateStructuredJson({
        systemInstruction: `Compare the anchor Lost/Found item against up to 5 candidates using their hidden_fingerprint micro-defects, stickers, and distinctive markers to resolve lookalike items (e.g., identical black earbuds). Return refined_visual_similarity in [0..1] and a concise micro_defect_overlap_note.`,
        input: JSON.stringify(comparisonInput),
        responseJsonSchema: BATCH_COMPARISON_JSON_SCHEMA,
        zodSchema: BatchVisualComparisonSchema,
      });

      for (const entry of batchResult.candidates) {
        refinedVisualMap.set(entry.candidate_id, {
          sim: entry.refined_visual_similarity,
          note: entry.micro_defect_overlap_note,
        });
      }
    } catch (err) {
      console.warn(
        "[spatioTemporalMatcher] Batch visual comparison fallback:",
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  const rankedMatches: MatchCandidate[] = [];
  for (const item of topFive) {
    const pairKey = `${item.lostItem.id}__${item.foundItem.id}`;
    const refined = refinedVisualMap.get(pairKey);
    const finalVisualSim = refined ? refined.sim : item.baselineVisualSim;

    const scored = calculateMatchScore({
      visualSim: finalVisualSim,
      semanticSim: item.semanticSim,
      driftScore: item.driftScore,
      hoursApart: item.hoursApart,
    });

    if (scored.overallScore < threshold) {
      continue;
    }

    const reasoning = refined
      ? `${refined.note} • ${item.driftReason} (${Math.round(scored.overallScore * 100)}% overall confidence).`
      : `Matched via ${item.attrReasons.join(", ") || "semantic traits"} and ${item.driftReason} within ${Math.round(item.hoursApart)}h (${Math.round(scored.overallScore * 100)}% overall confidence).`;

    rankedMatches.push({
      id: `match-${item.lostItem.id}-${item.foundItem.id}`,
      lost_item_id: item.lostItem.id,
      found_item_id: item.foundItem.id,
      lost_item: item.lostItem,
      found_item: item.foundItem,
      overall_score: scored.overallScore,
      embedding_similarity: item.semanticSim,
      drift_score: item.driftScore,
      attribute_score: finalVisualSim,
      breakdown: scored.breakdown,
      reasoning,
      drift_path: item.driftPath,
      drift_reason: item.driftReason,
      match_reasons: [
        ...item.attrReasons,
        `Spatial campus drift: ${item.driftReason}`,
        `Time compatibility: ${Math.round(scored.timeCompatibility * 100)}% (${Math.round(item.hoursApart)}h delta)`,
        ...(refined ? [`Micro-defect check: ${refined.note}`] : []),
      ],
      created_at: new Date().toISOString(),
    });
  }

  rankedMatches.sort((a, b) => b.overall_score - a.overall_score);

  if (rankedMatches.length > 0) {
    await store.saveMatches(rankedMatches);
    const best = rankedMatches[0];
    if (best) {
      await store.updateItemStatus(best.lost_item_id, "MATCHED");
      await store.updateItemStatus(best.found_item_id, "MATCHED");
    }
  }

  return rankedMatches;
}
