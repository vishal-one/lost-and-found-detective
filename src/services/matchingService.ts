import type {
  MatchCandidate,
  NotificationRecord,
  PrivateItemEvidence,
  PublicItem,
} from "@/schemas/detective";
import { computeDriftScore } from "@/services/campusGraph";
import { cosineSimilarity } from "@/services/geminiClient";
import type { DetectiveStore } from "@/services/store";

const MATCH_THRESHOLD = 0.52;
const HIGH_CONFIDENCE_ALERT_THRESHOLD = 0.65;

function computeAttributeScore(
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
    reasons.push(`Category match: ${lost.public_summary.category}`);
  }

  const lostColor = lost.public_summary.primary_color.toLowerCase();
  const foundColor = found.public_summary.primary_color.toLowerCase();
  if (
    lostColor === foundColor ||
    lostColor.includes(foundColor) ||
    foundColor.includes(lostColor)
  ) {
    score += 0.25;
    reasons.push(`Color profile: ${found.public_summary.primary_color}`);
  }

  const lostBrand = lost.public_summary.brand_hint?.toLowerCase();
  const foundBrand = found.public_summary.brand_hint?.toLowerCase();
  if (
    lostBrand &&
    foundBrand &&
    (lostBrand.includes(foundBrand) || foundBrand.includes(lostBrand))
  ) {
    score += 0.2;
    reasons.push(`Brand alignment: ${found.public_summary.brand_hint}`);
  }

  return {
    score: Number(Math.min(1, score).toFixed(3)),
    reasons,
  };
}

/**
 * Autonomously discovers and ranks opposite-direction (`LOST` <-> `FOUND`) candidate matches
 * for a newly created item using intake embedding similarity (55%), campus graph drift score (25%),
 * and structured attribute alignment (20%). Emits proactive notifications on high-confidence hits.
 */
export async function runAutonomousMatching(
  store: DetectiveStore,
  anchorItem: PublicItem,
  anchorEvidence: PrivateItemEvidence,
): Promise<MatchCandidate[]> {
  const allItems = await store.listPublicItems();
  const oppositeType = anchorItem.report_type === "LOST" ? "FOUND" : "LOST";
  const candidates = allItems.filter(
    (item) => item.report_type === oppositeType && item.status !== "RECOVERED",
  );

  const discovered: MatchCandidate[] = [];

  for (const candidate of candidates) {
    const candidateEvidence = await store.getPrivateEvidence(candidate.id);
    if (!candidateEvidence) {
      continue;
    }

    const lostItem = anchorItem.report_type === "LOST" ? anchorItem : candidate;
    const foundItem = anchorItem.report_type === "FOUND" ? anchorItem : candidate;

    const embeddingSimilarity = cosineSimilarity(
      anchorEvidence.embedding,
      candidateEvidence.embedding,
    );
    const drift = computeDriftScore(lostItem.zone_id, foundItem.zone_id);
    const attr = computeAttributeScore(lostItem, foundItem);

    const overallScore = Number(
      Math.min(1, embeddingSimilarity * 0.55 + drift.score * 0.25 + attr.score * 0.2).toFixed(3),
    );

    if (overallScore < MATCH_THRESHOLD) {
      continue;
    }

    const match: MatchCandidate = {
      id: `match-${lostItem.id}-${foundItem.id}`,
      lost_item_id: lostItem.id,
      found_item_id: foundItem.id,
      lost_item: lostItem,
      found_item: foundItem,
      overall_score: overallScore,
      embedding_similarity: embeddingSimilarity,
      drift_score: drift.score,
      attribute_score: attr.score,
      drift_path: drift.path,
      drift_reason: drift.reason,
      match_reasons: [
        ...attr.reasons,
        `Spatial campus drift: ${drift.reason}`,
        `Multimodal embedding similarity: ${Math.round(embeddingSimilarity * 100)}%`,
      ],
      created_at: new Date().toISOString(),
    };

    discovered.push(match);
  }

  discovered.sort((a, b) => b.overall_score - a.overall_score);
  const topMatches = discovered.slice(0, 5);

  if (topMatches.length > 0) {
    await store.saveMatches(topMatches);
    const best = topMatches[0];
    if (best) {
      await store.updateItemStatus(best.lost_item_id, "MATCHED");
      await store.updateItemStatus(best.found_item_id, "MATCHED");

      if (best.overall_score >= HIGH_CONFIDENCE_ALERT_THRESHOLD) {
        const notification: NotificationRecord = {
          id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          recipient_uid: best.lost_item.reporter_uid,
          type: "MATCH_FOUND",
          title: `Proactive Match Found (${Math.round(best.overall_score * 100)}%)`,
          message: `"${best.found_item.public_summary.title}" at ${best.found_item.zone_id} matches "${best.lost_item.public_summary.title}". Start spoiler-free blind verification to claim.`,
          related_item_id: best.found_item_id,
          match_score: best.overall_score,
          read: false,
          created_at: new Date().toISOString(),
        };
        await store.addNotification(notification);
      }
    }
  }

  return topMatches;
}
