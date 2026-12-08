import { beforeEach, describe, expect, it } from "vitest";
import { runForensicIntake } from "@/agents/forensicIntake";
import { calculateMatchScore, runSpatioTemporalMatching } from "@/agents/spatioTemporalMatcher";
import { computeDriftScore } from "@/services/campusGraph";
import { getStore, resetMemoryStore } from "@/services/store";

describe("Unit: Spatio-Temporal Matcher & Campus Drift Graph", () => {
  beforeEach(() => {
    resetMemoryStore();
  });

  it("rejects impossible timelines where foundTimestamp precedes lostTimestamp beyond 30-min buffer", async () => {
    const store = getStore();
    const lostAt = "2026-12-08T14:00:00.000Z";
    const foundEarlier = "2026-12-08T13:15:00.000Z"; // 45 mins earlier

    const foundRes = await runForensicIntake(
      {
        report_type: "FOUND",
        zone_id: "CENTRAL_LIBRARY",
        event_timestamp: foundEarlier,
        description: "White earbuds case found near silent study desk",
      },
      { store },
    );

    const lostRes = await runForensicIntake(
      {
        report_type: "LOST",
        zone_id: "CENTRAL_LIBRARY",
        event_timestamp: lostAt,
        description: "White earbuds case lost near silent study desk",
      },
      { store },
    );

    const matches = await runSpatioTemporalMatching(lostRes.publicItem, lostRes.privateEvidence, {
      store,
    });
    expect(matches.some((m) => m.found_item_id === foundRes.publicItem.id)).toBe(false);
  });

  it("rewards downstream security desk drift higher than unrelated distant zones", () => {
    const deskDrift = computeDriftScore("LECTURE_HALL_2", "ACADEMIC_GUARD_DESK");
    const mainGateDrift = computeDriftScore("LECTURE_HALL_2", "MAIN_GATE_SECURITY");
    const distantHostelDrift = computeDriftScore("LECTURE_HALL_2", "HOSTEL_BLOCK_A");

    expect(deskDrift.reason).toContain("+15% security desk drift bonus");
    expect(mainGateDrift.reason).toContain("+15% security desk drift bonus");
    expect(deskDrift.score).toBeGreaterThan(distantHostelDrift.score);
    expect(mainGateDrift.score).toBeGreaterThan(distantHostelDrift.score);
  });

  it("ranks an identical micro-defect earbuds match above a generic lookalike via 40/25/20/15 weights", () => {
    const exactDefect = calculateMatchScore({
      visualSim: 0.96,
      semanticSim: 0.88,
      driftScore: 0.9,
      hoursApart: 2,
    });

    const genericLookalike = calculateMatchScore({
      visualSim: 0.45,
      semanticSim: 0.82,
      driftScore: 0.8,
      hoursApart: 2,
    });

    expect(exactDefect.overallScore).toBeGreaterThan(0.85);
    expect(genericLookalike.overallScore).toBeLessThan(0.7);
    expect(exactDefect.overallScore).toBeGreaterThan(genericLookalike.overallScore);
  });
});
