import { beforeEach, describe, expect, it, vi } from "vitest";
import { evaluateVerificationResponse, startBlindVerification } from "@/agents/blindVerifier";
import { runForensicIntake } from "@/agents/forensicIntake";
import type { GeminiAdapter } from "@/services/geminiClient";
import { getStore, resetMemoryStore } from "@/services/store";

describe("Unit: Blind Verification Rubric & Anti-Scam Guard", () => {
  beforeEach(() => {
    resetMemoryStore();
  });

  it("routes scores >= 80 to VERIFIED, 55..79 to ESCALATED_ADMIN, and < 55 to REJECTED", async () => {
    const store = getStore();

    const makeMockGemini = (
      points: number,
      decision: "VERIFIED" | "ESCALATED_ADMIN" | "REJECTED",
    ): GeminiAdapter => ({
      isConfigured: () => true,
      generateStructuredJson: vi.fn(async ({ zodSchema }) => {
        // Phase A questions vs Phase B scoring
        const candidateQuestions = {
          questions: [
            "Describe any subtle scratches on the case.",
            "Mention any stickers or interior markings.",
          ],
        };
        if (zodSchema.safeParse(candidateQuestions).success) {
          return candidateQuestions;
        }
        return {
          confidence_score: points / 100,
          total_points: points,
          rubric_breakdown: {
            hidden_visual_details: Math.round(points * 0.45),
            contents_or_accessories: Math.round(points * 0.25),
            time_and_zone_plausibility: Math.round(points * 0.15),
            secondary_proof: Math.round(points * 0.15),
          },
          decision,
          detective_reply: `Decision routed as ${decision}.`,
          next_question: null,
          admin_comparison: decision === "ESCALATED_ADMIN" ? "Partial visual alignment." : null,
          matched_evidence_count: points >= 80 ? 3 : points >= 55 ? 2 : 0,
        };
      }) as GeminiAdapter["generateStructuredJson"],
      generateMultimodalEmbedding: vi.fn(async () => new Array<number>(768).fill(0.05)),
    });

    const s1 = await startBlindVerification("item-found-earbuds-01", "user-verified", {
      store,
      gemini: makeMockGemini(88, "VERIFIED"),
    });
    const r1 = await evaluateVerificationResponse(
      s1.id,
      "Diagonal scratch + green lanyard",
      undefined,
      {
        store,
        gemini: makeMockGemini(88, "VERIFIED"),
      },
    );
    expect(r1.status).toBe("VERIFIED");

    const s2 = await startBlindVerification("item-found-white-buds-04", "user-gray", {
      store,
      gemini: makeMockGemini(68, "ESCALATED_ADMIN"),
    });
    const r2 = await evaluateVerificationResponse(
      s2.id,
      "Mark near LED, Library 3rd floor",
      undefined,
      {
        store,
        gemini: makeMockGemini(68, "ESCALATED_ADMIN"),
      },
    );
    expect(r2.status).toBe("ESCALATED_ADMIN");

    const s3 = await startBlindVerification("item-found-white-buds-05", "user-wrong", {
      store,
      gemini: makeMockGemini(22, "REJECTED"),
    });
    const r3 = await evaluateVerificationResponse(
      s3.id,
      "Red case with cracked screen",
      undefined,
      {
        store,
        gemini: makeMockGemini(22, "REJECTED"),
      },
    );
    expect(r3.status).toBe("REJECTED");
  });

  it("triggers anti-scam account lockout after 3 failed claims on ELECTRONICS", async () => {
    const store = getStore();
    const attackerUid = "scammer-uid-77";

    const foundLaptop = await runForensicIntake(
      {
        report_type: "FOUND",
        zone_id: "LECTURE_HALL_1",
        description: "Black Dell laptop charger with white tape near plug",
      },
      { store },
    );

    for (let i = 0; i < 3; i += 1) {
      const session = await startBlindVerification(foundLaptop.publicItem.id, attackerUid, {
        store,
      });
      const evaluated = await evaluateVerificationResponse(
        session.id,
        "Silver Apple MacBook charger",
        undefined,
        { store },
      );
      expect(evaluated.status).toBe("REJECTED");
    }

    const fourthAttempt = await startBlindVerification(foundLaptop.publicItem.id, attackerUid, {
      store,
    });
    expect(fourthAttempt.status).toBe("ESCALATED_ADMIN");
    expect(fourthAttempt.account_flagged).toBe(true);
  });
});
