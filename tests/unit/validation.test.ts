import { describe, expect, it } from "vitest";
import {
  CreateItemRequestSchema,
  RecoveryConfirmRequestSchema,
  WhatsAppImportRequestSchema,
} from "@/schemas/detective";

describe("Unit: Zod Input & Upload Validation", () => {
  it("rejects invalid MIME types such as application/pdf and .exe", () => {
    const pdfPayload = CreateItemRequestSchema.safeParse({
      report_type: "FOUND",
      zone_id: "CENTRAL_LIBRARY",
      image_base64: "JVBERi0xLjQKJcOkw7zDtsOf",
      image_mime_type: "application/pdf",
    });
    expect(pdfPayload.success).toBe(false);

    const exePayload = CreateItemRequestSchema.safeParse({
      report_type: "FOUND",
      zone_id: "CENTRAL_LIBRARY",
      image_base64: "TVqQAAMAAAAEAAAA",
      image_mime_type: "application/x-msdownload",
    });
    expect(exePayload.success).toBe(false);
  });

  it("rejects oversized (> 4 MB decoded) image payloads", () => {
    const oversized = "A".repeat(5_600_000);
    const res = CreateItemRequestSchema.safeParse({
      report_type: "FOUND",
      zone_id: "MAIN_GATE_SECURITY",
      image_base64: oversized,
      image_mime_type: "image/webp",
    });
    expect(res.success).toBe(false);
  });

  it("rejects invalid 4-digit OTP formats", () => {
    expect(
      RecoveryConfirmRequestSchema.safeParse({ recovery_id: "handoff-1", otp: "123" }).success,
    ).toBe(false);
    expect(
      RecoveryConfirmRequestSchema.safeParse({ recovery_id: "handoff-1", otp: "12345" }).success,
    ).toBe(false);
    expect(
      RecoveryConfirmRequestSchema.safeParse({ recovery_id: "handoff-1", otp: "ab12" }).success,
    ).toBe(false);
    expect(
      RecoveryConfirmRequestSchema.safeParse({ recovery_id: "handoff-1", otp: "9042" }).success,
    ).toBe(true);
  });

  it("rejects overly long WhatsApp pastes (> 25,000 chars)", () => {
    const hugeChat = "Found wallet at library\n".repeat(1200);
    expect(hugeChat.length).toBeGreaterThan(25_000);
    expect(WhatsAppImportRequestSchema.safeParse({ raw_chat: hugeChat }).success).toBe(false);
  });
});
