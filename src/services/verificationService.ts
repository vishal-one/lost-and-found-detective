import crypto from "node:crypto";
import {
  VerificationEvaluationSchema,
  type NotificationRecord,
  type PrivateItemEvidence,
  type PublicItem,
  type VerificationEvaluation,
  type VerificationSession,
} from "@/schemas/detective";
import { isGeminiConfigured } from "@/services/env";
import { generateStructuredJson } from "@/services/geminiClient";
import type { DetectiveStore } from "@/services/store";

const VERIFICATION_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    confidence_score: { type: "number" },
    decision: { type: "string", enum: ["VERIFIED", "NEEDS_MORE_PROOF", "REJECTED"] },
    detective_reply: { type: "string" },
    next_question: { type: ["string", "null"] },
    matched_evidence_count: { type: "integer" },
  },
  required: [
    "confidence_score",
    "decision",
    "detective_reply",
    "next_question",
    "matched_evidence_count",
  ],
};

function buildInitialQuestion(publicItem: PublicItem, evidence: PrivateItemEvidence): string {
  if (evidence.extracted_identity.has_identity) {
    return "To protect privacy, personal details on this badge are hidden. Please state the full name, student/roll ID number, or department printed on the item, plus any sticker or mark on the back.";
  }
  if (publicItem.public_summary.category === "ELECTRONICS") {
    return "Without seeing hidden inspection photos, describe any specific scratches, dents, attached lanyards/charms, or custom engravings/initials on this device.";
  }
  if (publicItem.public_summary.category === "WALLET") {
    return "Describe two items or cards inside the wallet, along with any distinctive wear, button/zipper detail, or stickers.";
  }
  return "Describe one distinctive hidden mark, micro-defect, sticker, or internal item that only the rightful owner would know.";
}

function evaluateDeterministically(
  answer: string,
  secondaryNote: string | undefined,
  evidence: PrivateItemEvidence,
  previousConfidence: number,
  turnsCount: number,
): VerificationEvaluation {
  const combinedAnswer = `${answer} ${secondaryNote ?? ""}`.toLowerCase();
  const evidenceTokens = [
    ...evidence.hidden_fingerprint.micro_defects,
    ...evidence.hidden_fingerprint.distinctive_markers,
    ...evidence.hidden_fingerprint.contents_visible,
    evidence.extracted_identity.full_name ?? "",
    evidence.extracted_identity.roll_or_id_number ?? "",
    evidence.extracted_identity.department_hint ?? "",
  ]
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  const stopWords = new Set([
    "the",
    "and",
    "near",
    "with",
    "from",
    "that",
    "this",
    "both",
    "side",
    "inside",
    "corner",
    "item",
    "small",
    "tiny",
    "faint",
  ]);
  const meaningfulTokens = Array.from(new Set(evidenceTokens.filter((t) => !stopWords.has(t))));

  let hits = 0;
  for (const token of meaningfulTokens) {
    if (combinedAnswer.includes(token)) {
      hits += 1;
    }
  }

  // Also check exact roll/ID match if present
  const idNum = evidence.extracted_identity.roll_or_id_number?.toLowerCase();
  const exactIdHit = Boolean(idNum && combinedAnswer.includes(idNum));

  const hitRatio = meaningfulTokens.length > 0 ? hits / Math.min(6, meaningfulTokens.length) : 0;
  const scoreBoost = exactIdHit ? 0.92 : Math.min(0.95, previousConfidence * 0.4 + hitRatio * 0.9);
  const confidence = Number(Math.max(0.1, Math.min(0.98, scoreBoost)).toFixed(2));

  if (confidence >= 0.72 || exactIdHit || hits >= 3) {
    return {
      confidence_score: Math.max(0.8, confidence),
      decision: "VERIFIED",
      detective_reply:
        "Ownership verified! Your description aligns closely with the sealed micro-evidence on file. You may now schedule a safe recovery handoff.",
      next_question: null,
      matched_evidence_count: Math.max(2, hits),
    };
  }

  if (turnsCount >= 3 && confidence < 0.35) {
    return {
      confidence_score: confidence,
      decision: "REJECTED",
      detective_reply:
        "Verification could not be confirmed after multiple attempts because the details did not match our sealed evidence.",
      next_question: null,
      matched_evidence_count: hits,
    };
  }

  return {
    confidence_score: confidence,
    decision: "NEEDS_MORE_PROOF",
    detective_reply:
      "Partial match noted, but we need one more specific detail to confirm ownership without guessing.",
    next_question:
      "Can you mention a specific scratch location, attached strap/sticker, or exact item contained inside?",
    matched_evidence_count: hits,
  };
}

/**
 * Starts a spoiler-free blind ownership verification session for a FOUND item.
 */
export async function startBlindVerification(
  store: DetectiveStore,
  foundItemId: string,
  claimantUid: string,
  lostItemId?: string,
): Promise<VerificationSession> {
  const publicItem = await store.getPublicItem(foundItemId);
  if (!publicItem) {
    throw new Error("Found item not found.");
  }
  const evidence = await store.getPrivateEvidence(foundItemId);
  if (!evidence) {
    throw new Error("Private verification evidence is unavailable for this item.");
  }

  const firstQuestion = buildInitialQuestion(publicItem, evidence);
  const now = new Date().toISOString();

  const session: VerificationSession = {
    id: `verify-${crypto.randomUUID().slice(0, 8)}`,
    found_item_id: foundItemId,
    lost_item_id: lostItemId ?? null,
    claimant_uid: claimantUid,
    status: "IN_PROGRESS",
    confidence_score: 0.15,
    turns_count: 0,
    questions_asked: [firstQuestion],
    messages: [
      {
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        role: "system",
        content:
          "Blind Verification Protocol active: Hidden micro-defects and OCR identity remain sealed until verified.",
        timestamp: now,
      },
      {
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        role: "detective",
        content: firstQuestion,
        timestamp: now,
      },
    ],
    created_at: now,
    updated_at: now,
  };

  await store.saveVerificationSession(session);
  return session;
}

/**
 * Evaluates a claimant's response against sealed private evidence without ever leaking secrets.
 */
export async function respondToBlindVerification(
  store: DetectiveStore,
  params: {
    verificationId: string;
    foundItemId: string;
    answer: string;
    secondaryProofNote?: string;
  },
): Promise<VerificationSession> {
  const session = await store.getVerificationSession(params.verificationId);
  if (!session || session.found_item_id !== params.foundItemId) {
    throw new Error("Verification session not found.");
  }
  if (session.status !== "IN_PROGRESS") {
    return session;
  }

  const evidence = await store.getPrivateEvidence(params.foundItemId);
  const publicItem = await store.getPublicItem(params.foundItemId);
  if (!evidence || !publicItem) {
    throw new Error("Item evidence missing.");
  }

  const now = new Date().toISOString();
  const nextTurns = session.turns_count + 1;

  session.messages.push({
    id: `msg-${crypto.randomUUID().slice(0, 8)}`,
    role: "claimant",
    content: params.secondaryProofNote
      ? `${params.answer}\n[Additional note: ${params.secondaryProofNote}]`
      : params.answer,
    timestamp: now,
  });

  let evaluation: VerificationEvaluation;
  if (isGeminiConfigured()) {
    try {
      const systemInstruction = `You are a strict, spoiler-free Lost & Found Blind Verification Judge.
Compare the claimant's answer against the SEALED GROUND TRUTH below.
CRITICAL SECURITY RULE: NEVER reveal, quote, or hint at any unmentioned micro-defect, distinctive marker, or OCR identity value in detective_reply or next_question!
If the claimant names at least 2 distinct sealed details (or exact ID/roll number), return decision "VERIFIED" with confidence_score >= 0.80.
If turn ${nextTurns} >= 3 and details clearly contradict ground truth, return "REJECTED".
Otherwise return "NEEDS_MORE_PROOF" with a non-leading follow-up next_question.`;

      const prompt = `Public Item: ${publicItem.public_summary.title} (${publicItem.public_summary.category})
Sealed Ground Truth Micro-Defects: ${JSON.stringify(evidence.hidden_fingerprint.micro_defects)}
Sealed Ground Truth Markers: ${JSON.stringify(evidence.hidden_fingerprint.distinctive_markers)}
Sealed Ground Truth Contents: ${JSON.stringify(evidence.hidden_fingerprint.contents_visible)}
Sealed Identity: ${JSON.stringify(evidence.extracted_identity)}
Prior Questions: ${JSON.stringify(session.questions_asked)}
Claimant Latest Answer: ${params.answer}
Secondary Proof Note: ${params.secondaryProofNote ?? "None"}`;

      evaluation = await generateStructuredJson({
        systemInstruction,
        input: prompt,
        responseJsonSchema: VERIFICATION_JSON_SCHEMA,
        zodSchema: VerificationEvaluationSchema,
      });
    } catch {
      evaluation = evaluateDeterministically(
        params.answer,
        params.secondaryProofNote,
        evidence,
        session.confidence_score,
        nextTurns,
      );
    }
  } else {
    evaluation = evaluateDeterministically(
      params.answer,
      params.secondaryProofNote,
      evidence,
      session.confidence_score,
      nextTurns,
    );
  }

  session.turns_count = nextTurns;
  session.confidence_score = evaluation.confidence_score;
  session.updated_at = new Date().toISOString();

  if (evaluation.decision === "VERIFIED") {
    session.status = "VERIFIED";
    await store.updateItemStatus(params.foundItemId, "VERIFIED");
    const notif: NotificationRecord = {
      id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      recipient_uid: session.claimant_uid,
      type: "VERIFICATION_PASSED",
      title: "Ownership Verified — Ready for Handoff",
      message: `Your blind verification for "${publicItem.public_summary.title}" passed (${Math.round(evaluation.confidence_score * 100)}% confidence). Schedule your safe campus pickup.`,
      related_item_id: params.foundItemId,
      match_score: evaluation.confidence_score,
      read: false,
      created_at: new Date().toISOString(),
    };
    await store.addNotification(notif);
  } else if (evaluation.decision === "REJECTED") {
    session.status = "REJECTED";
  }

  const replyText = evaluation.next_question
    ? `${evaluation.detective_reply}\n\nNext question: ${evaluation.next_question}`
    : evaluation.detective_reply;

  if (evaluation.next_question) {
    session.questions_asked.push(evaluation.next_question);
  }

  session.messages.push({
    id: `msg-${crypto.randomUUID().slice(0, 8)}`,
    role: "detective",
    content: replyText,
    timestamp: new Date().toISOString(),
  });

  await store.saveVerificationSession(session);
  return session;
}
