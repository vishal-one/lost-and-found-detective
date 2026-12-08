import { describe, expect, it } from "vitest";
import {
  GET as getAdminEscalations,
  PATCH as patchAdminEscalations,
} from "@/app/api/admin/escalations/route";
import { POST as escalateVerify } from "@/app/api/verify/escalate/route";
import { POST as startVerify } from "@/app/api/verify/start/route";
import { getStore } from "@/services/store";

describe("Unit & Integration: Talk to Campus Management Escape Hatch", () => {
  it("rejects invalid escalation payloads with HTTP 400", async () => {
    const req = new Request("http://localhost/api/verify/escalate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "10.0.0.41",
      },
      body: JSON.stringify({
        verification_id: "verif-demo",
        found_item_id: "found-1",
        reason: "short",
        contact_info: "a",
      }),
    });

    const res = await escalateVerify(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBeTruthy();
  });

  it("escalates a verification session with MGMT-XXXX ticket, surfaces it first in admin queue, and persists admin_note", async () => {
    const store = getStore();
    const foundItemId = "item-found-earbuds-01";

    const startReq = new Request("http://localhost/api/verify/start", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "10.0.0.42",
      },
      body: JSON.stringify({
        found_item_id: foundItemId,
        claimant_uid: "demo-claimant-mgmt",
      }),
    });

    const startRes = await startVerify(startReq);
    expect(startRes.status).toBe(201);
    const startJson = await startRes.json();
    const verificationId = startJson.verification_id as string;

    const escReq = new Request("http://localhost/api/verify/escalate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "10.0.0.43",
      },
      body: JSON.stringify({
        verification_id: verificationId,
        found_item_id: foundItemId,
        reason:
          "I cannot remember whether the lid sticker faded off, but I have my purchase receipt.",
        contact_info: "2024CS099 · student@campus.edu",
        in_person_proof_note: "Can pair earbuds live with my phone at the Security Desk.",
      }),
    });

    const escRes = await escalateVerify(escReq);
    expect(escRes.status).toBe(200);
    const escJson = await escRes.json();

    expect(escJson.status).toBe("ESCALATED_ADMIN");
    expect(escJson.ticket_code).toMatch(/^MGMT-\d{4}$/);
    expect(escJson.assigned_desk).toBeTruthy();

    const traces = await store.listAgentTraces(foundItemId);
    const mgmtTrace = traces.find(
      (t) =>
        t.agent_name === "BlindVerifierAgent" &&
        t.action === "USER_MANAGEMENT_ESCALATION" &&
        t.correlation_id === foundItemId,
    );
    expect(mgmtTrace).toBeDefined();

    const adminGetRes = await getAdminEscalations();
    expect(adminGetRes.status).toBe(200);
    const adminJson = await adminGetRes.json();
    expect(adminJson.escalations[0].id).toBe(verificationId);
    expect(adminJson.escalations[0].escalation_source).toBe("USER_REQUESTED");
    expect(adminJson.escalations[0].ticket_code).toBe(escJson.ticket_code);

    const patchReq = new Request("http://localhost/api/admin/escalations", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "APPROVE",
        target_id: verificationId,
        admin_note: "Verified student invoice at desk.",
      }),
    });
    const patchRes = await patchAdminEscalations(patchReq);
    expect(patchRes.status).toBe(200);
    const patchJson = await patchRes.json();
    expect(patchJson.session.admin_note).toBe("Verified student invoice at desk.");
    expect(patchJson.session.status).toBe("VERIFIED");
  });
});
