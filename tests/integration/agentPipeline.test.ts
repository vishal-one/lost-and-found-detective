import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { evaluateVerificationResponse, startBlindVerification } from "@/agents/blindVerifier";
import { processNewItemPipeline } from "@/agents/orchestrator";
import { confirmHandover, scheduleHandover } from "@/agents/recoveryCoordinator";
import type { GeminiAdapter } from "@/services/geminiClient";
import { getStore, resetMemoryStore } from "@/services/store";

describe("Integration: Full 5-Agent Pipeline & Privacy Isolation", () => {
  beforeEach(() => {
    resetMemoryStore();
  });

  it("(a) processes Found Student ID triggering PII redaction + Proactive OCR Alert", async () => {
    const store = getStore();
    const pngBase64 = (
      await sharp({
        create: { width: 100, height: 60, channels: 3, background: { r: 230, g: 240, b: 255 } },
      })
        .png()
        .toBuffer()
    ).toString("base64");

    const mockGemini: GeminiAdapter = {
      isConfigured: () => true,
      generateStructuredJson: vi.fn(async () => ({
        report_type: "FOUND",
        public_summary: {
          title: "University Smart ID Badge",
          category: "ID_CARD",
          primary_color: "Blue & White",
          brand_hint: "Campus RFID",
          zone_normalized: "CENTRAL_LIBRARY",
          clean_description: "Student ID card found near Central Library printer.",
        },
        hidden_fingerprint: {
          micro_defects: ["Bent bottom-right corner"],
          distinctive_markers: ["Red library barcode sticker"],
          contents_visible: ["RFID badge"],
        },
        extracted_identity: {
          has_identity: true,
          full_name: "Aarav Sharma",
          roll_or_id_number: "2024CS042",
          department_hint: "CSE",
        },
        pii_bounding_boxes: [
          { label: "Student Photo", ymin: 150, xmin: 100, ymax: 750, xmax: 380 },
          { label: "Roll Number", ymin: 200, xmin: 420, ymax: 700, xmax: 880 },
        ],
        urgency: {
          level: "CRITICAL",
          reason: "Official student identity and RFID access badge.",
          panic_checklist: ["Notify campus security desk", "Pause RFID access"],
        },
      })) as GeminiAdapter["generateStructuredJson"],
      generateMultimodalEmbedding: vi.fn(async () => new Array<number>(768).fill(0.08)),
    };

    const result = await processNewItemPipeline(
      {
        report_type: "FOUND",
        zone_id: "CENTRAL_LIBRARY",
        description: "Found student ID card at Central Library",
        image_base64: pngBase64,
        image_mime_type: "image/png",
      },
      { store, gemini: mockGemini },
    );

    expect(result.item.pii_redacted_count).toBe(2);
    expect(result.triage.proactiveOcrAlert?.type).toBe("PROACTIVE_OCR_ALERT");
    expect(result.triage.preVerifiedTicket?.status).toBe("VERIFIED");

    // Ensure items_private fields never appear in public queries
    const publicList = await store.listPublicItems();
    const serialized = JSON.stringify(publicList);
    expect(serialized).not.toContain("Aarav Sharma");
    expect(serialized).not.toContain("2024CS042");
    expect(serialized).not.toContain("hidden_fingerprint");
  });

  it("(b) executes Lost -> Found -> Match -> Blind Verify -> OTP Handover + Karma with traces from all 5 agents", async () => {
    const store = getStore();
    const sharedVec = new Array<number>(768).fill(0.11);

    const mockGemini: GeminiAdapter = {
      isConfigured: () => true,
      generateStructuredJson: vi.fn(async ({ input, zodSchema }) => {
        const textInput = typeof input === "string" ? input : JSON.stringify(input);

        // Batch visual comparison (Agent 2)
        if (textInput.includes("candidate_id")) {
          return {
            candidates: [
              {
                candidate_id: JSON.parse(textInput)[0].candidate_id,
                refined_visual_similarity: 0.95,
                micro_defect_overlap_note: "Both report orange paracord knot & tiny star scratch.",
              },
            ],
          };
        }

        // Phase A questions (Agent 3)
        if (textInput.includes("Phase A (Questioning)")) {
          return {
            questions: [
              "Describe any custom fob or cord attached to the keyring.",
              "Describe any scratch or distinctive mark on the keys.",
            ],
          };
        }

        // Phase B scoring (Agent 3)
        if (textInput.includes("Phase B (Scoring)")) {
          return {
            confidence_score: 0.94,
            total_points: 94,
            rubric_breakdown: {
              hidden_visual_details: 42,
              contents_or_accessories: 24,
              time_and_zone_plausibility: 15,
              secondary_proof: 13,
            },
            decision: "VERIFIED",
            detective_reply: "Ownership verified (94/100).",
            next_question: null,
            admin_comparison: null,
            matched_evidence_count: 3,
          };
        }

        // Intake (Agent 1)
        const isFound = textInput.includes("Report Type: FOUND");
        const parsed = {
          report_type: isFound ? "FOUND" : "LOST",
          public_summary: {
            title: "Silver Dormitory Keychain",
            category: "KEYS",
            primary_color: "Silver",
            brand_hint: "Godrej",
            zone_normalized: isFound ? "ACADEMIC_GUARD_DESK" : "LECTURE_HALL_1",
            clean_description: isFound
              ? "Keychain turned in at Academic Guard Desk."
              : "Misplaced silver hostel keys near Lecture Hall 1.",
          },
          hidden_fingerprint: {
            micro_defects: ["Tiny star scratch on brass tag"],
            distinctive_markers: ["Orange paracord knot fob"],
            contents_visible: ["2 silver keys", "1 brass locker key"],
          },
          extracted_identity: {
            has_identity: false,
            full_name: null,
            roll_or_id_number: null,
            department_hint: null,
          },
          pii_bounding_boxes: [],
          urgency: {
            level: "CRITICAL",
            reason: "Room access keys.",
            panic_checklist: ["Check guard desk", "Notify hostel warden"],
          },
        };
        return zodSchema.parse(parsed);
      }) as GeminiAdapter["generateStructuredJson"],
      generateMultimodalEmbedding: vi.fn(async () => sharedVec),
    };

    // 1. LOST report
    const lostPipe = await processNewItemPipeline(
      {
        report_type: "LOST",
        zone_id: "LECTURE_HALL_1",
        event_timestamp: "2026-12-08T08:00:00.000Z",
        description: "Lost silver hostel keys with orange paracord fob",
        reporter_uid: "owner-keys-01",
      },
      { store, gemini: mockGemini },
    );
    expect(lostPipe.triage.cctvSlip).not.toBeNull();

    // 2. FOUND report
    const foundPipe = await processNewItemPipeline(
      {
        report_type: "FOUND",
        zone_id: "ACADEMIC_GUARD_DESK",
        event_timestamp: "2026-12-08T08:30:00.000Z",
        description: "Found silver keys turned in at Academic Guard Desk",
        reporter_uid: "finder-hero-01",
      },
      { store, gemini: mockGemini },
    );
    expect(foundPipe.matches.length).toBeGreaterThanOrEqual(1);

    // 3. Blind Verification (Agent 3)
    const verifyStart = await startBlindVerification(foundPipe.item.id, "owner-keys-01", {
      store,
      gemini: mockGemini,
      lostItemId: lostPipe.item.id,
    });
    const verified = await evaluateVerificationResponse(
      verifyStart.id,
      "Orange paracord knot fob and tiny star scratch on brass tag",
      { note: "Hostel allotment slip" },
      { store, gemini: mockGemini },
    );
    expect(verified.status).toBe("VERIFIED");

    // 4. Recovery OTP Handover + Finder Karma (Agent 5)
    const ticket = await scheduleHandover(
      {
        verificationId: verified.id,
        foundItemId: foundPipe.item.id,
        claimantUid: "owner-keys-01",
        scheduledSlot: "5:00 PM - 5:30 PM",
      },
      { store },
    );
    const confirmed = await confirmHandover(ticket.id, ticket.otp_code, { store });
    expect(confirmed.status).toBe("RECOVERED");
    expect(await store.getKarmaPoints("finder-hero-01")).toBe(50);

    // 5. Public feed hides archived RECOVERED item & never leaks private fields
    const publicFeed = await store.listPublicItems(false);
    expect(publicFeed.some((i) => i.id === foundPipe.item.id)).toBe(false);
    expect(JSON.stringify(publicFeed)).not.toContain("hidden_fingerprint");

    // 6. Verify traces were emitted across all 5 agents
    const traces = await store.listAgentTraces();
    const agentNames = new Set(traces.map((t) => t.agent_name));
    expect(agentNames.has("ForensicIntakeAgent")).toBe(true);
    expect(agentNames.has("SpatioTemporalMatcherAgent")).toBe(true);
    expect(agentNames.has("TriageNotifierAgent")).toBe(true);
    expect(agentNames.has("BlindVerifierAgent")).toBe(true);
    expect(agentNames.has("RecoveryCoordinatorAgent")).toBe(true);
  });
});
