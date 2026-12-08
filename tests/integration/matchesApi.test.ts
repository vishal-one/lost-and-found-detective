import { beforeEach, describe, expect, it } from "vitest";
import { POST as postItem } from "@/app/api/items/route";
import { GET as getMatches } from "@/app/api/matches/route";
import { POST as respondVerify } from "@/app/api/verify/respond/route";
import { POST as startVerify } from "@/app/api/verify/start/route";
import { resetRateLimitStore } from "@/services/rateLimit";
import { resetMemoryStore } from "@/services/store";

describe("Integration: Enhanced GET /api/matches Board API", () => {
  beforeEach(() => {
    resetMemoryStore();
    resetRateLimitStore();
  });

  it("returns enriched lost/found pairs with breakdown and reporter names while stripping all items_private fields", async () => {
    const res = await getMatches(new Request("http://localhost/api/matches"));
    expect(res.status).toBe(200);
    const data = await res.json();

    expect(Array.isArray(data.matches)).toBe(true);
    expect(data.matches.length).toBeGreaterThanOrEqual(1);

    const first = data.matches[0];
    expect(first.total_score).toBeGreaterThanOrEqual(80);
    expect(first.status).toBe("PENDING");
    expect(first.breakdown).toEqual(
      expect.objectContaining({
        visual: expect.any(Number),
        semantic: expect.any(Number),
        spatial: expect.any(Number),
        temporal: expect.any(Number),
      }),
    );

    expect(first.lost_item.title).toBeTruthy();
    expect(first.lost_item.formatted_zone).toBe("Lecture Hall 1");
    expect(first.lost_item.reported_by_name).toBe("Vishal Kumar");
    expect(first.lost_item.reporter_role).toBe("STUDENT");

    expect(first.found_item.title).toBeTruthy();
    expect(first.found_item.formatted_zone).toBe("Academic Guard Desk");
    expect(first.found_item.reported_by_name).toContain("Guard Desk");
    expect(first.found_item.pickup_checkpoint).toBeTruthy();
    expect(first.recovery_ticket).toBeNull();

    const serialized = JSON.stringify(data);
    expect(serialized).not.toContain("hidden_fingerprint");
    expect(serialized).not.toContain("raw_image_storage_path");
    expect(serialized).not.toContain("raw_image_data_url");
    expect(serialized).not.toContain("extracted_identity");
  });

  it("supports ?status=VERIFIED and ?min_score= filtering and attaches recovery_ticket after verification", async () => {
    // Submit a matching Found wallet so we have >= 2 matches, then verify the earbuds pair
    await postItem(
      new Request("http://localhost/api/items", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.88" },
        body: JSON.stringify({
          report_type: "FOUND",
          zone_id: "MAIN_GATE_SECURITY",
          description:
            "Brown Woodland leather bi-fold wallet with brass snap button, frayed corner stitching, and 2024 Robotics Club sticker inside.",
          reporter_uid: "guard-desk-staff",
        }),
      }),
    );

    const startRes = await startVerify(
      new Request("http://localhost/api/verify/start", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.89" },
        body: JSON.stringify({
          found_item_id: "item-found-earbuds-01",
          claimant_uid: "demo-student-01",
        }),
      }),
    );
    expect(startRes.status).toBe(201);
    const startJson = await startRes.json();

    const respondRes = await respondVerify(
      new Request("http://localhost/api/verify/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.90" },
        body: JSON.stringify({
          found_item_id: "item-found-earbuds-01",
          verification_id: startJson.verification_id,
          answer:
            "Diagonal hairline scratch near USB-C port, neon lime-green lanyard loop, VK initials inside lid near lecture hall 1.",
          secondary_proof_note: "Sony WF invoice PDF",
        }),
      }),
    );
    expect(respondRes.status).toBe(200);

    const verifiedRes = await getMatches(
      new Request("http://localhost/api/matches?status=VERIFIED"),
    );
    expect(verifiedRes.status).toBe(200);
    const verifiedJson = await verifiedRes.json();
    expect(verifiedJson.matches.length).toBeGreaterThanOrEqual(1);

    const verifiedMatch = verifiedJson.matches[0];
    expect(verifiedMatch.status).toBe("VERIFIED");
    expect(verifiedMatch.verification_id).toBe(startJson.verification_id);
    expect(verifiedMatch.recovery_ticket).not.toBeNull();
    expect(verifiedMatch.recovery_ticket.otp_code).toMatch(/^\d{4}$/);

    const highScoreRes = await getMatches(new Request("http://localhost/api/matches?min_score=99"));
    expect(highScoreRes.status).toBe(200);
    const highScoreJson = await highScoreRes.json();
    expect(highScoreJson.matches.every((m: { total_score: number }) => m.total_score >= 99)).toBe(
      true,
    );
  });
});
