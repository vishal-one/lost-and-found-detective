import { beforeEach, describe, expect, it } from "vitest";
import { GET as getHealth } from "@/app/api/health/route";
import {
  GET as getHandoffs,
  PATCH as confirmHandoff,
  POST as scheduleHandoff,
} from "@/app/api/handoff/route";
import { POST as importChat } from "@/app/api/import/route";
import { GET as getItems, POST as postItem } from "@/app/api/items/route";
import { GET as getMatches } from "@/app/api/matches/route";
import { GET as getNotifications, PATCH as readNotifications } from "@/app/api/notifications/route";
import { POST as respondVerify } from "@/app/api/verify/respond/route";
import { POST as startVerify } from "@/app/api/verify/start/route";
import { resetRateLimitStore } from "@/services/rateLimit";
import { resetMemoryStore } from "@/services/store";

describe("Lost & Found Detective API Integration", () => {
  beforeEach(() => {
    resetMemoryStore();
    resetRateLimitStore();
  });

  it("reports healthy demo-memory mode without exposing secrets", async () => {
    const res = await getHealth();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.store_mode).toBe("demo-memory");
    expect(body.gemini_configured).toBe(false);
    expect(JSON.stringify(body)).not.toContain("PRIVATE_KEY");
  });

  it("creates a LOST item, matches autonomously, keeps public items spoiler-free, and completes blind verification + OTP handoff", async () => {
    // 1. Submit a new FOUND wallet matching the seeded LOST wallet at MESS_CANTEEN
    const createReq = new Request("http://localhost/api/items", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.5" },
      body: JSON.stringify({
        report_type: "FOUND",
        zone_id: "MAIN_GATE_SECURITY",
        description:
          "Brown Woodland leather bi-fold wallet turned in. Has frayed corner stitching, brass snap button, and 2024 Robotics Club sticker inside.",
      }),
    });

    const createRes = await postItem(createReq);
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.trace.unified_vision_call).toBe(true);
    expect(created.trace.embedding_computed).toBe(true);
    expect(created.matches.length).toBeGreaterThanOrEqual(1);

    const foundItemId = created.item.id as string;

    // 2. Verify GET /api/items never leaks hidden_fingerprint, extracted_identity, or embedding
    const listRes = await getItems(new Request("http://localhost/api/items"));
    const listData = await listRes.json();
    const rawJson = JSON.stringify(listData);
    expect(rawJson).not.toContain("hidden_fingerprint");
    expect(rawJson).not.toContain("extracted_identity");
    expect(rawJson).not.toContain("Ananya Sharma");

    // 3. Verify matches and proactive notifications were generated
    const matchesRes = await getMatches(new Request("http://localhost/api/matches"));
    const matchesData = await matchesRes.json();
    expect(matchesData.matches.length).toBeGreaterThanOrEqual(2);

    const notifRes = await getNotifications();
    const notifData = await notifRes.json();
    expect(notifData.unread_count).toBeGreaterThanOrEqual(1);

    // 4. Start Blind Verification on the newly found wallet
    const startRes = await startVerify(
      new Request("http://localhost/api/verify/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ found_item_id: foundItemId }),
      }),
    );
    expect(startRes.status).toBe(201);
    const { session } = await startRes.json();
    expect(session.status).toBe("IN_PROGRESS");

    // 5. Submit accurate sealed details to pass blind verification
    const respondRes = await respondVerify(
      new Request("http://localhost/api/verify/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          found_item_id: foundItemId,
          verification_id: session.id,
          answer:
            "It has frayed corner stitching, a brass snap button, and a 2024 Robotics Club sticker inside.",
        }),
      }),
    );
    expect(respondRes.status).toBe(200);
    const verifiedBody = await respondRes.json();
    expect(verifiedBody.session.status).toBe("VERIFIED");

    // 6. Schedule Recovery Handoff and verify invalid OTP fails while valid OTP succeeds
    const schedRes = await scheduleHandoff(
      new Request("http://localhost/api/handoff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          verification_id: session.id,
          found_item_id: foundItemId,
          handoff_zone_id: "MAIN_GATE_SECURITY",
          scheduled_slot: "5:00 PM - 5:30 PM",
        }),
      }),
    );
    expect(schedRes.status).toBe(201);
    const { handoff } = await schedRes.json();
    expect(handoff.otp_code).toMatch(/^\d{4}$/);

    const badConfirm = await confirmHandoff(
      new Request("http://localhost/api/handoff", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recovery_id: handoff.id, otp: "9999" }),
      }),
    );
    if (handoff.otp_code !== "9999") {
      expect(badConfirm.status).toBe(400);
    }

    const goodConfirm = await confirmHandoff(
      new Request("http://localhost/api/handoff", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recovery_id: handoff.id, otp: handoff.otp_code }),
      }),
    );
    expect(goodConfirm.status).toBe(200);
    const confirmed = await goodConfirm.json();
    expect(confirmed.handoff.status).toBe("RECOVERED");

    const handoffsList = await (await getHandoffs()).json();
    expect(handoffsList.handoffs[0].status).toBe("RECOVERED");
  });

  it("extracts reports from WhatsApp chat digest and marks notifications read", async () => {
    const importRes = await importChat(
      new Request("http://localhost/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          raw_chat:
            "[10:05] Priya: Lost my blue backpack near Central Library!\n[10:15] Guard: Found silver hostel keys near Mess Canteen",
          default_zone: "CENTRAL_LIBRARY",
        }),
      }),
    );
    expect(importRes.status).toBe(201);
    const imported = await importRes.json();
    expect(imported.imported_count).toBe(2);

    const markRes = await readNotifications(
      new Request("http://localhost/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mark_all: true }),
      }),
    );
    expect(markRes.status).toBe(200);
    const marked = await markRes.json();
    expect(marked.unread_count).toBe(0);
  });
});
