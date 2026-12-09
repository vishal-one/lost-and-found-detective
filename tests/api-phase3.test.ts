import { beforeEach, describe, expect, it } from "vitest";
import {
  GET as getEscalations,
  PATCH as patchEscalations,
} from "@/app/api/admin/escalations/route";
import { GET as getHealth } from "@/app/api/health/route";
import { GET as getItems, POST as postItem } from "@/app/api/items/route";
import { POST as confirmRecovery } from "@/app/api/recovery/confirm/route";
import { GET as getTraces } from "@/app/api/traces/route";
import { POST as transcribeAudio } from "@/app/api/transcribe/route";
import { POST as respondVerify } from "@/app/api/verify/respond/route";
import { GET as resumeVerify, POST as startVerify } from "@/app/api/verify/start/route";
import { POST as whatsappImport } from "@/app/api/whatsapp-import/route";
import { resetRateLimitStore } from "@/services/rateLimit";
import { resetMemoryStore } from "@/services/store";

describe("Phase 3 Secure, Validated API Routes", () => {
  beforeEach(() => {
    resetMemoryStore();
    resetRateLimitStore();
  });

  it("GET /api/health returns Phase 3 structured service health", async () => {
    const res = await getHealth();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body.mode).toBe("demo");
    expect(body.services).toEqual({ gemini: false, firebase: false });
    expect(typeof body.timestamp).toBe("string");
  });

  it("GET /api/items supports ?type=, ?q= semantic search, ?zone=, and ?include_traces=true without exposing items_private", async () => {
    // Trigger an intake so traces exist
    await postItem(
      new Request("http://localhost/api/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          report_type: "LOST",
          zone_id: "CENTRAL_LIBRARY",
          description: "Blue scientific calculator left near study desk",
        }),
      }),
    );

    const res = await getItems(
      new Request(
        "http://localhost/api/items?type=FOUND&q=earbuds&zone=ACADEMIC_GUARD_DESK&include_traces=true",
      ),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items.length).toBeGreaterThanOrEqual(1);
    expect(body.items[0].report_type).toBe("FOUND");
    expect(body.items[0].zone_id).toBe("ACADEMIC_GUARD_DESK");
    expect(Array.isArray(body.traces)).toBe(true);
    expect(JSON.stringify(body)).not.toContain("hidden_fingerprint");
  });

  it("POST /api/whatsapp-import filters banter and returns ignored_messages_count, extracted_items, and instant_matches", async () => {
    const res = await whatsappImport(
      new Request("http://localhost/api/whatsapp-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          raw_chat: [
            "[09:00] Amit: lol check this meme haha",
            "[09:01] Priya: anyone up for chai at canteen?",
            "[09:05] Rahul: Found brown Woodland leather wallet with brass snap button and frayed corner stitching at Main Gate Security",
          ].join("\n"),
          default_zone: "MAIN_GATE_SECURITY",
        }),
      }),
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.ignored_messages_count).toBe(2);
    expect(body.extracted_items.length).toBe(1);
    expect(body.instant_matches.length).toBeGreaterThanOrEqual(1);
    expect(body.traces.length).toBeGreaterThanOrEqual(1);
  });

  it("POST /api/verify/respond auto-issues recovery_ticket on VERIFIED and POST /api/recovery/confirm completes handover", async () => {
    const startRes = await startVerify(
      new Request("http://localhost/api/verify/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          found_item_id: "item-found-earbuds-01",
          claimant_uid: "demo-student-01",
        }),
      }),
    );
    expect(startRes.status).toBe(201);
    const startBody = await startRes.json();
    expect(startBody.verification_id).toBeDefined();
    expect(startBody.questions.length).toBeGreaterThanOrEqual(2);
    expect(startBody.attempts_remaining).toBe(3);

    const respondRes = await respondVerify(
      new Request("http://localhost/api/verify/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          found_item_id: "item-found-earbuds-01",
          verification_id: startBody.verification_id,
          answer:
            "Diagonal hairline scratch near USB-C port, neon lime-green lanyard loop, VK initials inside lid near lecture hall 1.",
          secondary_proof_note: "Sony WF receipt attached",
        }),
      }),
    );
    expect(respondRes.status).toBe(200);
    const respondBody = await respondRes.json();
    expect(respondBody.verdict).toBe("VERIFIED");
    expect(respondBody.rubric_scores).toBeDefined();
    expect(respondBody.recovery_ticket).toBeDefined();
    expect(respondBody.recovery_ticket.otp_code).toMatch(/^\d{4}$/);

    const confirmRes = await confirmRecovery(
      new Request("http://localhost/api/recovery/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recovery_id: respondBody.recovery_ticket.id,
          otp: respondBody.recovery_ticket.otp_code,
        }),
      }),
    );
    expect(confirmRes.status).toBe(200);
    const confirmBody = await confirmRes.json();
    expect(confirmBody.status).toBe("RECOVERED");
    expect(confirmBody.finder_karma_awarded).toBe(50);
  });

  it("supports GET/PATCH /api/admin/escalations and grouped GET /api/traces", async () => {
    // Trigger an ESCALATED_ADMIN claim (55-79 points)
    const startRes = await startVerify(
      new Request("http://localhost/api/verify/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          found_item_id: "item-found-earbuds-01",
          claimant_uid: "partial-owner-01",
        }),
      }),
    );
    const { verification_id } = await startRes.json();

    const respondRes = await respondVerify(
      new Request("http://localhost/api/verify/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          found_item_id: "item-found-earbuds-01",
          verification_id,
          answer: "Diagonal scratch near USB-C port",
          secondary_proof_note: "Receipt photo note",
        }),
      }),
    );
    const respondBody = await respondRes.json();
    expect(respondBody.verdict).toBe("ESCALATED_ADMIN");

    const escList = await (await getEscalations()).json();
    expect(escList.escalations.length).toBeGreaterThanOrEqual(1);

    const approveRes = await patchEscalations(
      new Request("http://localhost/api/admin/escalations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "APPROVE",
          target_id: verification_id,
          admin_note: "Checked student ID at guard desk",
        }),
      }),
    );
    expect(approveRes.status).toBe(200);
    const approved = await approveRes.json();
    expect(approved.session.status).toBe("VERIFIED");
    expect(approved.recovery_ticket).toBeDefined();

    const simRes = await patchEscalations(
      new Request("http://localhost/api/admin/escalations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SIMULATE_7_DAYS" }),
      }),
    );
    expect(simRes.status).toBe(200);
    const simBody = await simRes.json();
    expect(simBody.escalation.agedItemsCount).toBeGreaterThanOrEqual(1);

    const tracesRes = await getTraces();
    expect(tracesRes.status).toBe(200);
    const tracesBody = await tracesRes.json();
    expect(tracesBody.traces.length).toBeGreaterThanOrEqual(1);
    expect(tracesBody.grouped.length).toBeGreaterThanOrEqual(1);
  });

  it("enforces HTTP 429 rate limiting with Retry-After header", async () => {
    process.env.AI_RATE_LIMIT_MAX = "2";
    resetRateLimitStore();

    const makeReq = () =>
      new Request("http://localhost/api/items", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "192.168.1.99" },
        body: JSON.stringify({
          report_type: "LOST",
          zone_id: "LECTURE_HALL_1",
          description: "Black umbrella near lecture hall",
        }),
      });

    expect((await postItem(makeReq())).status).toBe(201);
    expect((await postItem(makeReq())).status).toBe(201);
    const limited = await postItem(makeReq());
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBeTruthy();

    delete process.env.AI_RATE_LIMIT_MAX;
  });

  it("normalizes audio/webm;codecs=opus in POST /api/transcribe and resumes verified tickets via GET /api/verify/start", async () => {
    const trRes = await transcribeAudio(
      new Request("http://localhost/api/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.77" },
        body: JSON.stringify({
          audio_base64: "data:audio/webm;codecs=opus;base64,UklGRg==",
          mime_type: "audio/webm;codecs=opus",
        }),
      }),
    );
    expect(trRes.status).toBe(200);
    const trBody = await trRes.json();
    expect(trBody.mime_type).toBe("audio/webm");
    expect(typeof trBody.transcript).toBe("string");

    // Verify GET /api/verify/start resumes an existing verified ticket without overwriting it
    const startRes = await startVerify(
      new Request("http://localhost/api/verify/start", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.78" },
        body: JSON.stringify({
          found_item_id: "item-found-earbuds-01",
          lost_item_id: "item-lost-earbuds-01",
          claimant_uid: "demo-student-01",
        }),
      }),
    );
    const { verification_id } = await startRes.json();

    await respondVerify(
      new Request("http://localhost/api/verify/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.79" },
        body: JSON.stringify({
          found_item_id: "item-found-earbuds-01",
          verification_id,
          answer:
            "Diagonal hairline scratch near USB-C port, neon lime-green lanyard loop, VK initials inside lid near lecture hall 1.",
          secondary_proof_note: "Sony WF receipt attached",
        }),
      }),
    );

    const resumedRes = await resumeVerify(
      new Request(
        "http://localhost/api/verify/start?found_item_id=item-found-earbuds-01&claimant_uid=demo-student-01",
      ),
    );
    expect(resumedRes.status).toBe(200);
    const resumedBody = await resumedRes.json();
    expect(resumedBody.session.status).toBe("VERIFIED");
    expect(resumedBody.session.admin_comparison).toBeUndefined();
    expect(resumedBody.recovery_ticket).not.toBeNull();
    expect(resumedBody.recovery_ticket.otp_hash).toBeUndefined();
  });
});
